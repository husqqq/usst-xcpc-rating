"""Season practice milestones. Only the display layer combines these with Elo."""
from collections import defaultdict
from datetime import datetime, timedelta
import re
from time import perf_counter
from zoneinfo import ZoneInfo

from loguru import logger
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Problem, ProblemSheet, ProblemSheetItem, UserProblemSolve,
    ExternalContest, ExternalContestResult, Season, SeasonPracticeRating, SystemSetting, utcnow,
)
from app.schemas import PracticeRatingConfig, PracticeTierStep

BEIJING = ZoneInfo("Asia/Shanghai")
CONFIG_KEY = "practice_rating_config"


def season_time(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=BEIJING)


def current_season(db: Session, *, lock=False):
    stmt = select(Season).where(Season.is_current)
    if lock:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    return db.scalar(stmt)


def get_practice_config(db: Session, season: Season | None = None) -> PracticeRatingConfig:
    setting = db.get(SystemSetting, CONFIG_KEY)
    config = PracticeRatingConfig.model_validate(setting.value_json if setting else {})
    season = season or current_season(db)
    config.season_start_at = season.start_at if season else None
    return config


def update_practice_config(db: Session, payload: PracticeRatingConfig) -> None:
    season = current_season(db, lock=True)
    if season and payload.season_start_at:
        season.start_at = season_time(payload.season_start_at)
    db.merge(SystemSetting(key=CONFIG_KEY, value_json=payload.model_dump(exclude={"season_start_at"})))
    recalculate_season_practice_ratings(db)
    db.commit()
    logger.info("Practice config updated season_id={season_id}", season_id=season.id if season else None)


def classify_online_contest(platform: str, external_id: str, title: str) -> str | None:
    platform, cid, title = platform.lower(), external_id.lower(), title.lower()
    divs = set(re.findall(r"div\.?\s*([1-4])\b", title))
    if platform == "codeforces":
        if re.search("april fools|kotlin heroes|unrated|icpc|mirror", title):
            return None
        if {"1", "2"} <= divs or re.search(r"global round|codeton|pinely|good bye|\bhello\s+20\d\d", title):
            return "cf_div1_div2"
        if "educational codeforces" in title:
            divs.add("2")
        return f"cf_div{min(divs)}" if divs else None
    if platform == "atcoder":
        if cid.startswith(("agc", "ahc", "adt", "awc")):
            return None
        if cid.startswith("abc") or "beginner contest" in title:
            return "atc_abc"
        if cid.startswith("arc") or "regular contest" in title:
            if "1" in divs or "arc++" in title or "regular contest++" in title:
                return "atc_arc_div1"
            if "2" in divs or "arc--" in title or "regular contest--" in title:
                return "atc_arc_div2"
            return "atc_arc"
    if platform == "nowcoder" and not re.search("多校|寒假|暑假|训练营|集训营", title):
        for name, key in (("挑战赛", "challenge"), ("练习赛", "practice"), ("月赛", "newbie"), ("周赛", "weekly")):
            if name in title:
                return "nc_" + key
    return None


def normalize_problem_slot(index: str, merge_subproblems=True):
    index = index.strip().upper()
    match = re.fullmatch(r"([A-Z]+)\d+", index) if merge_subproblems else None
    return match[1] if match else index


def practice_metadata(contest, season, config):
    key = contest.practice_tier_override or classify_online_contest(contest.platform, contest.external_id, contest.title)
    tier = config.tiers.get(key)
    custom = contest.practice_steps_override
    steps = [PracticeTierStep.model_validate(s) for s in custom] if custom else (tier.steps if tier else [])
    eligible = bool(
        config.enabled and season and season.is_current and not season.is_frozen
        and not contest.is_hidden and contest.practice_enabled is not False
        and season.start_at <= contest.start_time and (not season.end_at or contest.start_time <= season.end_at)
        and (custom or (tier and (tier.enabled or contest.practice_enabled is True)))
    )
    return dict(practice_tier=key, practice_tier_label=tier.label if tier else None,
                practice_enabled=contest.practice_enabled, practice_tier_override=contest.practice_tier_override,
                practice_steps_override=custom, practice_effective_steps=steps,
                is_practice_eligible=eligible, has_custom_steps=bool(custom))


def _milestone(steps, total, solved):
    best, label = 0, None
    if total and solved:
        for step in steps:
            match = step.match
            required = match.count if match.kind == "exact" else max(1, total - match.offset)
            deci = round(step.points * 10)
            if solved >= required and deci > best:
                best = deci
                name = (f"{required} 题" if match.kind == "exact" else
                        f"N-{match.offset}" if match.offset else "AK")
                label = f"{name} → +{step.points:g}"
    return best, label


def _slots(contest, result, merge):
    indices = {p["index"] for p in contest.problems_json}
    total = len({normalize_problem_slot(i, merge) for i in indices})
    start = int(contest.start_time.timestamp())
    slots = {}
    count = 0
    for index, cell in (result.problems_json if result else {}).items():
        if index not in indices or cell.get("status") not in ("ac", "upsolved"):
            continue
        count += 1
        slot = normalize_problem_slot(index, merge)
        stamp = cell.get("ac_time")
        if stamp is None:
            elapsed = cell.get("time_seconds")
            stamp = start + (elapsed if elapsed is not None else contest.duration_seconds)
        slots[slot] = min(stamp, slots.get(slot, stamp))
    return total, count, sorted(slots.items(), key=lambda pair: (pair[1], pair[0]))


def _week(day):
    year, week, _ = day.isocalendar()
    return f"{year}-W{week:02}"


def contest_progress(contest, result, config, meta, season, events=None):
    total, count, slots = _slots(contest, result, config.merge_subproblems)
    points = previous = 0
    matched = None
    if meta["is_practice_eligible"]:
        for k, (_, stamp) in enumerate(slots, 1):
            best, label = _milestone(meta["practice_effective_steps"], total, k)
            delta, previous = best - previous, best
            if delta <= 0:
                continue
            ac = datetime.fromtimestamp(stamp, BEIJING)
            if ac < season.start_at or (season.end_at and ac > season.end_at):
                continue
            points += delta
            matched = label
            if events is not None:
                events.append(dict(
                    source="contest", id=f"{contest.id}-{k}", contest_id=contest.id, platform=contest.platform,
                    external_id=contest.external_id, title=contest.title, tier_key=meta["practice_tier"],
                    contest_date=contest.start_time.astimezone(BEIJING).date().isoformat(),
                    participation_type=result.participation_type, total_slots=total, solved_slots=k,
                    slot_labels=[slot for slot, _ in slots[:k]], ac_time=stamp, ac_date=ac.date().isoformat(),
                    week_key=_week(ac), raw_points=delta / 10, matched_label=label,
                ))
    return dict(solved_count=count, total_count=len(contest.problems_json), merged_slots=len(slots),
                total_slots=total, has_merged_subproblems=total < len(contest.problems_json),
                participation_type=result.participation_type if result else "none",
                earned_points=points / 10, matched_label=matched)


def result_fields(*args):
    progress = contest_progress(*args)
    return dict(practice_points=progress["earned_points"], merged_solved_slots=progress["merged_slots"])


def normalize_problem_key(platform, key):
    key = str(key).strip()
    return key.upper() if platform == "codeforces" else key.lower() if platform == "atcoder" else key


def contest_problem_key(contest, problem):
    key = problem.get("problem_id")
    if not key and contest.platform == "codeforces" and problem.get("index"):
        key = contest.external_id + problem["index"]
    return normalize_problem_key(contest.platform, key or "")


def problem_points(problem, config, *, in_published_sheet: bool = False):
    atcoder = problem.platform == "atcoder"
    if atcoder and any(s.lower().startswith("ahc") for s in (problem.problem_key, problem.contest_external_id or "")):
        return 0, None
    steps = config.rating_difficulty_steps
    value = problem.manual_difficulty
    if value is None:
        if atcoder:
            value, steps = problem.official_score, config.atcoder_score_steps
        else:
            value = problem.official_difficulty
    deci, label = 0, None
    if value is not None:
        for step in steps:
            if step.min_value <= value and (step.max_value is None or value < step.max_value):
                deci, label = round(step.points * 10), f"{value} → +{step.points:g}"
                break
    floor_deci = round(config.sheet_min_points * 10) if (in_published_sheet and config.sheet_min_points > 0) else 0
    if deci < floor_deci:
        prefix = f"{value} (题单保底)" if value is not None else "题单保底"
        return floor_deci, f"{prefix} → +{config.sheet_min_points:g}"
    return deci, label


def _ledger(events, config, now):
    days, weeks = defaultdict(list), defaultdict(list)
    events.sort(key=lambda e: (e["ac_time"], e["id"]), reverse=True)
    for event in events:
        days[event["ac_date"]].append(event)
    daily, weekly = [], []
    today = now.astimezone(BEIJING).date()
    raw_total = season_sum = today_deci = week_deci = 0
    for day, group in days.items():
        week = group[0]["week_key"]
        raw = sum(round(e["raw_points"] * 10) for e in group)
        if config.problem_daily_cap is not None:
            problems = sum(round(e["raw_points"] * 10) for e in group if e.get("source") == "problem")
            raw -= max(0, problems - round(config.problem_daily_cap * 10))
        earned = min(raw, round(config.daily_cap * 10))
        raw_total += raw
        weeks[week].append(earned)
        if day == today.isoformat():
            today_deci = earned
        daily.append(dict(date=day, week_key=week, raw_points=raw / 10, after_daily_cap=earned / 10,
                          daily_capped=raw > earned, contests=list(dict.fromkeys(e["title"] for e in group))))
    for week, amounts in weeks.items():
        monday = datetime.strptime(week + "-1", "%G-W%V-%u")
        label = f"{monday:%m/%d} ~ {monday + timedelta(days=6):%m/%d}"
        subtotal = sum(amounts)
        earned = min(subtotal, round(config.weekly_cap * 10))
        season_sum += earned
        if week == _week(today):
            week_deci = earned
        weekly.append(dict(week_key=week, week_label=label, sum_daily_points=subtotal / 10,
                           after_weekly_cap=earned / 10, weekly_capped=subtotal > earned, days_count=len(amounts)))
    caps = {name: getattr(config, name) for name in ("daily_cap", "weekly_cap", "season_cap", "problem_daily_cap")}
    return dict(practice_deci_points=min(season_sum, round(config.season_cap * 10)), raw_deci_points=raw_total,
                today_deci_points=today_deci, week_deci_points=week_deci, updated_at=now,
                contests_scored_count=len({e["contest_id"] for e in events if "contest_id" in e}),
                problems_scored_count=sum(e.get("source") == "problem" for e in events),
                details_json=dict(contributions=events, daily_ledger=daily, weekly_ledger=weekly, **caps))


def recalculate_season_practice_ratings(db: Session) -> int:
    started = perf_counter()
    db.flush()
    season = current_season(db, lock=True)
    if not season or season.is_frozen:
        return 0
    config = get_practice_config(db, season)
    existing = {r.user_id: r for r in db.scalars(
        select(SeasonPracticeRating).where(SeasonPracticeRating.season_id == season.id)
    )}
    by_user = defaultdict(list)
    dual = defaultdict(list)
    contests = select(ExternalContest).where(
        ExternalContest.start_time >= season.start_at, ~ExternalContest.is_hidden
    ).order_by(ExternalContest.id)
    eligible = {}
    if config.enabled:
        for contest in db.scalars(contests):
            meta = practice_metadata(contest, season, config)
            if meta["is_practice_eligible"]:
                eligible[contest.id] = (contest, meta)
    for result in db.scalars(select(ExternalContestResult).where(ExternalContestResult.contest_id.in_(eligible.keys()))):
        contest, meta = eligible[result.contest_id]
        events = []
        progress = contest_progress(contest, result, config, meta, season, events)
        uid = result.user_id
        if contest.platform == "codeforces" and meta["practice_tier"] in ("cf_div1", "cf_div2"):
            key = uid, contest.start_time
            score = progress["earned_points"], -contest.id
            dual[key].append((score, meta["practice_tier"], events))
        else:
            by_user[uid].extend(events)
    for (uid, _), entries in dual.items():
        if len({tier for _, tier, _ in entries}) > 1:
            entries = [max(entries, key=lambda entry: entry[0])]
        for _, _, events in entries:
            by_user[uid].extend(events)
    if config.enabled and config.problem_practice_enabled:
        excluded = {(c.platform, contest_problem_key(c, p))
                    for c, _ in eligible.values() for p in c.problems_json}
        published_sheet_pids = (
            set(db.scalars(
                select(ProblemSheetItem.problem_id)
                .join(ProblemSheet, ProblemSheet.id == ProblemSheetItem.sheet_id)
                .where(ProblemSheet.is_published.is_(True))
            ))
            if config.sheet_min_points > 0 else set()
        )
        query = select(UserProblemSolve, Problem).join(Problem, (
            (Problem.platform == UserProblemSolve.platform) &
            (Problem.problem_key == UserProblemSolve.problem_key)
        )).where(UserProblemSolve.first_ac_at >= season.start_at)
        if season.end_at:
            query = query.where(UserProblemSolve.first_ac_at <= season.end_at)
        for solve, problem in db.execute(query):
            if (solve.platform, normalize_problem_key(solve.platform, solve.problem_key)) in excluded:
                continue
            deci, label = problem_points(problem, config, in_published_sheet=(problem.id in published_sheet_pids))
            if not deci:
                continue
            ac = solve.first_ac_at.astimezone(BEIJING)
            manual = problem.manual_difficulty is not None
            by_user[solve.user_id].append(dict(
                source="problem", id=f"prob-{solve.platform}-{solve.problem_key}",
                platform=solve.platform, problem_key=solve.problem_key, title=problem.title or solve.problem_key,
                url=problem.url, is_manual_difficulty=manual, official_score=problem.official_score,
                effective_difficulty=problem.manual_difficulty if manual else problem.official_difficulty,
                ac_time=int(ac.timestamp()), ac_date=ac.date().isoformat(), week_key=_week(ac),
                raw_points=deci / 10, matched_label=label,
            ))
    now = utcnow()
    for uid in existing.keys() | by_user.keys():
        row = existing.get(uid) or SeasonPracticeRating(season_id=season.id, user_id=uid)
        for field, value in _ledger(by_user[uid], config, now).items():
            setattr(row, field, value)
        db.add(row)
    db.flush()
    logger.info(
        "Practice recalculated season_id={season_id} users_count={users_count} elapsed_ms={elapsed_ms}",
        season_id=season.id, users_count=len(by_user), elapsed_ms=round((perf_counter() - started) * 1000, 2),
    )
    return len(by_user)


def period_points(row, now):
    if not row:
        return 0, 0
    today = now.astimezone(BEIJING).date()
    today_iso = today.isoformat()
    week_key = _week(today)
    details = row.details_json or {}
    daily_ledger = details.get("daily_ledger")
    weekly_ledger = details.get("weekly_ledger")
    if isinstance(daily_ledger, list) and isinstance(weekly_ledger, list):
        day_pts = next((float(d.get("after_daily_cap", 0)) for d in daily_ledger if d.get("date") == today_iso), 0.0)
        wk_pts = next((float(w.get("after_weekly_cap", 0)) for w in weekly_ledger if w.get("week_key") == week_key), 0.0)
        return day_pts, wk_pts
    updated = row.updated_at.astimezone(BEIJING).date()
    return (row.today_deci_points / 10 if updated == today else 0,
            row.week_deci_points / 10 if _week(updated) == week_key else 0)


def month_points(row, now) -> float:
    if not row:
        return 0.0
    details = row.details_json or {}
    daily_ledger = details.get("daily_ledger") or []
    if not daily_ledger:
        return 0.0
    month_prefix = now.astimezone(BEIJING).strftime("%Y-%m-")
    weekly_caps = {
        str(w["week_key"]): round(float(w.get("after_weekly_cap", 0)) * 10)
        for w in (details.get("weekly_ledger") or [])
        if "week_key" in w
    }
    by_week: dict[str, int] = defaultdict(int)
    for d in daily_ledger:
        if str(d.get("date") or "").startswith(month_prefix):
            by_week[str(d.get("week_key") or "")] += round(float(d.get("after_daily_cap", 0)) * 10)
    total_deci = sum(min(deci_sum, weekly_caps.get(wk, deci_sum)) for wk, deci_sum in by_week.items())
    season_cap = details.get("season_cap")
    if isinstance(season_cap, (int, float)):
        total_deci = min(total_deci, round(float(season_cap) * 10))
    return total_deci / 10


def empty_practice_summary(db, season):
    config = get_practice_config(db, season)
    return dict(total_points=0, raw_points_total=0, today_points=0, this_week_points=0,
                problems_scored_count=0, contests_scored_count=0,
                **{key: getattr(config, key) for key in ("daily_cap", "weekly_cap", "season_cap", "problem_daily_cap")},
                contributions=[], daily_ledger=[], weekly_ledger=[])


def practice_summary(db, season, user_id):
    row = db.get(SeasonPracticeRating, (season.id, user_id))
    details = row.details_json if row else {}
    config = get_practice_config(db, season)
    today, week = period_points(row, utcnow()) if season.is_current else (0, 0)
    return dict(total_points=row.practice_deci_points / 10 if row else 0,
                raw_points_total=row.raw_deci_points / 10 if row else 0,
                today_points=today, this_week_points=week,
                problems_scored_count=row.problems_scored_count if row else 0,
                contests_scored_count=row.contests_scored_count if row else 0,
                **{key: details.get(key, getattr(config, key)) for key in ("daily_cap", "weekly_cap", "season_cap", "problem_daily_cap")},
                **{key: details.get(key, []) for key in ("contributions", "daily_ledger", "weekly_ledger")})
