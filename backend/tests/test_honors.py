"""Honors API lifecycle on the ephemeral PostgreSQL database."""

import pytest
from sqlalchemy import select

from app.database import SessionLocal
from app.models import Season, SeasonRating, User

ADMIN = "/api/admin/honors"
PUBLIC = "/api/honors"
A, B, C = "2026010001", "2026010002", "2026010003"
BASE = dict(title="测试赛", contest_month="2025-08", member_student_ids=[A])
XCPC = dict(BASE, category="xcpc", subtype="regional", award_level="gold", member_student_ids=[B, A],
            team_name="Eagles", solved_count=8, total_problems=10, overall_rank=4, total_teams=100,
            official_rank=1, official_teams=80)
GPLT = dict(BASE, category="gplt", subtype="national", award_level="nat2", score=230,
            gplt_cutoff_nat1=250, gplt_cutoff_nat2=220, gplt_cutoff_nat3=180)
LAN = dict(BASE, category="lanqiao", subtype="national", award_level="nat1", division="C/C++ A组")


@pytest.fixture
def admin(client):
    token = client.post("/api/auth/login", json={"username": "admin", "password": "test-admin-secret"})
    client.headers.update({"Authorization": "Bearer " + token.json()["access_token"]})
    users = [{"student_id": sid, "display_name": name, "grade": "大一"}
             for sid, name in zip((A, B, C), ("小张", "小李", "小王"))]
    assert client.post("/api/admin/users/batch", json={"users": users}).is_success
    return client


def create(client, item):
    response = client.post(ADMIN + "/awards", json=item)
    assert response.status_code == 201, response.text
    return response.json()


def test_lifecycle_and_profile(admin):
    with SessionLocal() as db:
        season = db.scalar(select(Season).where(Season.is_current))
        initial = season.initial_rating
        db.add(SeasonRating(season_id=season.id, user_id=db.scalar(select(User.id).where(User.student_id == B)),
                            current_rating=1900, max_rating=1900))
        db.commit()

    awards = []
    for rank, subtype, podium in [(1, "regional", None), (2, "invitational", "亚军"),
                                  (5, "city", "季军"), (4, "regional", None)]:
        item = dict(XCPC, subtype=subtype, official_rank=rank, podium_title=podium,
                    award_level="silver" if rank == 4 else "gold")
        award = create(admin, item)
        assert award["podium_title"] == podium
        assert [m["student_id"] for m in award["members"]] == [B, A]
        assert [m["current_rating"] for m in award["members"]] == [1900, initial]
        awards.append(award)
    create(admin, GPLT)
    create(admin, dict(LAN, contest_month="2026-05"))
    create(admin, dict(LAN, subtype="provincial", award_level="prov3", division="Python B组"))
    public = admin.get(PUBLIC).json()
    assert public["available_years"] == [2026, 2025]
    assert len(public["available_contests"]) == 6
    assert public["contests"][0]["contest_month"] == "2026-05"
    assert public["contests"][1]["subtype"] == "provincial"
    summary = public["summary"]
    assert summary.pop("members_count") == 2
    assert summary.pop("contests_count") == 6
    assert summary["total"] == 7
    assert summary["xcpc_regional"] == dict(gold=1, silver=1, bronze=0, total=2)
    assert summary["xcpc_inv_city"] == dict(gold=2, silver=0, bronze=0, total=2)
    assert summary["gplt"] == dict(nat1=0, nat2=1, nat3=0, total=1)
    assert summary["lanqiao"] == dict(nat1=1, nat2=0, nat3=0, prov1=0, prov2=0, prov3=1,
                                       national_total=1, provincial_total=1, total=2)
    profile = admin.get("/api/users/" + A).json()
    assert profile["honor_summary"] == summary
    assert len(profile["honors"]) == 7
    assert {a["official_rank"]: a["podium_title"] for a in profile["honors"] if a["category"] == "xcpc"} == {
        1: None, 2: "亚军", 5: "季军", 4: None,
    }
    assert profile["honors"][0]["category"] == "lanqiao"
    assert profile["honors"][1]["members"][0]["student_id"] == B
    assert admin.get("/api/users/" + B).json()["honor_summary"]["total"] == 4
    assert admin.get("/api/users/" + C).json()["honors"] == []

    for cat, total in {"xcpc_regional": 2, "xcpc_inv_city": 2, "xcpc": 4, "regional": 2,
                       "city": 1, "invitational": 1, "gplt": 1, "lanqiao": 2}.items():
        assert admin.get(PUBLIC, params={"category": cat}).json()["summary"]["total"] == total
    cid = awards[0]["honor_contest_id"]
    for params, total in [({"contest_id": cid}, 2), ({"award_level": "silver"}, 1), ({"year": 2026}, 1),
                          ({"search": "小李"}, 4), ({"search": B}, 4), ({"search": "eag"}, 4),
                          ({"search": "测试赛"}, 7), ({"search": "未知"}, 0)]:
        assert admin.get(PUBLIC, params=params).json()["summary"]["total"] == total
    gplt = admin.get(PUBLIC, params={"category": "gplt"}).json()["contests"][0]
    assert [gplt[f"gplt_cutoff_nat{i}"] for i in (1, 2, 3)] == [250, 220, 180]
    blocked = admin.delete("/api/admin/users/" + A)
    assert blocked.status_code == 409 and "获奖记录" in blocked.json()["detail"]
    for award, remaining in [(awards[0], 1), (awards[3], 0)]:
        assert admin.delete(f"{ADMIN}/awards/{award['id']}").status_code == 204
        options = admin.get(ADMIN + "/contests").json()
        assert [o["awards_count"] for o in options if o["id"] == cid] == ([1] if remaining else [])


def test_validation_and_access(client, admin):
    for item in (
        dict(GPLT, podium_title="冠军"), dict(LAN, podium_title="亚军"), dict(XCPC, podium_title="第四"),
        dict(LAN, division="C++ A组"), dict(LAN, division="C/C++ C组"), dict(LAN, subtype="provincial"),
        dict(GPLT, gplt_cutoff_nat1=200), dict(GPLT, gplt_cutoff_nat3=None), dict(GPLT, score=501),
        dict(GPLT, score=True), dict(GPLT, member_student_ids=[A, B]), dict(GPLT, team_name="team"),
        dict(XCPC, solved_count=11), dict(XCPC, member_student_ids=[A, B, C, "2026010004"]),
        dict(XCPC, member_student_ids=[A, A]), dict(XCPC, award_level="nat1"), dict(XCPC, team_name=" "),
        dict(XCPC, overall_rank=101), dict(XCPC, official_rank=81), dict(XCPC, subtype="provincial"),
        dict(XCPC, contest_month="2026-13"), dict(XCPC, total_problems=0), dict(XCPC, official_rank=0),
    ):
        assert admin.post(ADMIN + "/awards", json=item).status_code == 422, item
    assert admin.post(ADMIN + "/awards", json=dict(LAN, member_student_ids=["admin"])).status_code == 400
    client.headers.pop("Authorization")
    assert client.get(ADMIN + "/contests").status_code in (401, 403)
    assert client.get(PUBLIC).json()["summary"]["total"] == 0


@pytest.mark.parametrize("category,header,line", [
    ("xcpc", "赛事类型(区域赛/邀请赛/市赛),比赛名称,年月,奖项,队员学号,队名,过题数,总题数,总排名,总队数,正式排名,正式队数",
     f'市赛,"上海,站",2026-01,铜奖,{A}|{B},team,0,10,12,13,3,11'),
    ("gplt", "title,month,nat1,nat2,nat3,level,student,score", f"天梯赛,2026-04,230,180,150,国二,{A},200"),
    ("lanqiao", "赛段,比赛名称,年月,奖项,学号,组别", f"provincial,蓝桥杯,2026-03,prov1,{A},Java B组"),
])
def test_csv(admin, category, header, line):
    text = f"\ufeff# 注释\n\n{header}\n{line}\n{line.replace(A, '9999999999')}\n列不足\n"
    result = admin.post(ADMIN + "/import/preview", data={"category": category},
                        files={"file": ("honors.csv", text.encode(), "text/csv")})
    assert result.status_code == 200
    preview = result.json()
    assert [r["row"] for r in preview["rows"]] == [4, 5, 6]
    assert len(preview["errors"]) == 2
    assert "9999999999" in preview["rows"][1]["error"]
    assert preview["rows"][0]["matched_members"][0]["student_id"] == A
    assert preview["rows"][0]["podium_title"] is None
    assert admin.get(PUBLIC).json()["summary"]["total"] == 0
    result = admin.post(ADMIN + "/import/commit", json={"items": preview["valid_items"]})
    assert result.status_code == 201
    assert result.json() == {"created_count": 1, "contests_touched": 1}
    contest = admin.get(PUBLIC).json()["contests"][0]
    assert contest["category"] == category
    assert contest["awards"][0]["podium_title"] is None


def test_mock_podium_and_backfill_examples(client):
    from app.models import Contest, HonorAward
    from scripts.seed_mock_data import seed_mock_data

    seed_mock_data()
    with SessionLocal() as db:
        podium = db.execute(select(HonorAward.official_rank, HonorAward.podium_title)
                            .where(HonorAward.podium_title.is_not(None))).all()
        assert dict(podium) == {1: "冠军", 2: "亚军", 4: "季军"}
        contests = db.scalars(select(Contest).where(Contest.slug.like("mock-2026-%"))).all()
        assert len(contests) == 8
        prospects = {"2026000901": "陈未录", "2026000902": "林待补"}
        assert not db.scalar(select(User.id).where(User.student_id.in_(prospects.keys())))
        for contest in contests:
            raw = contest.raw_import_json["standings"]
            extra = {r["student_id"]: r["name"] for r in raw if r["student_id"] in prospects}
            assert extra == (prospects if contest.slug in {"mock-2026-r1", "mock-2026-r2"} else {})
            names = [r["name"] for r in raw if r["student_id"] is None]
            assert names == (["赵新星"] if contest.slug == "mock-2026-r3" else [])
            assert len(raw) == len(contest.entries) + len(extra) + len(names)


def test_xcpc_csv_podium_titles(admin):
    values = ["冠军", "亚军", "季军", "无", "", "-", "NONE", "1", "2", "3",
              "Champion", "Runner-Up", "runnerup", "Second Runner-Up"]
    expected = ["冠军", "亚军", "季军", None, None, None, None, "冠军", "亚军", "季军",
                "冠军", "亚军", "亚军", "季军"]
    lines = [f"regional,测试赛,2026-01,gold,{A},team{i},8,10,5,100,5,80,{value}"
             for i, value in enumerate([*values, "第四"])]
    preview = admin.post(ADMIN + "/import/preview",
                         data={"category": "xcpc", "csv_text": "\n".join(lines)}).json()
    assert [row["podium_title"] for row in preview["rows"][:-1]] == expected
    assert preview["rows"][-1]["error"] == "冠亚季军仅支持留空、无、冠军、亚军、季军"
    assert [item["podium_title"] for item in preview["valid_items"]] == expected
    assert admin.post(ADMIN + "/import/commit", json={"items": preview["valid_items"]}).status_code == 201
    awards = admin.get(PUBLIC).json()["contests"][0]["awards"]
    assert {a["team_name"]: a["podium_title"] for a in awards} == {
        f"team{i}": title for i, title in enumerate(expected)
    }


def test_cutoffs_and_atomicity(admin):
    url = ADMIN + "/import/preview"
    line = f"测试赛,2025-08,250,220,180,nat2,{A},230"
    conflict = line.replace("250", "240")
    preview = admin.post(url, data={"category": "gplt", "csv_text": line + "\n" + conflict}).json()
    assert len(preview["valid_items"]) == 1 and "分数线" in preview["errors"][0]
    other = dict(GPLT, gplt_cutoff_nat1=240)
    commit = ADMIN + "/import/commit"
    assert admin.post(commit, json={"items": [LAN, GPLT, other]}).status_code == 400
    assert admin.get(ADMIN + "/contests").json() == []
    response = admin.post(commit, json={"items": [GPLT, dict(GPLT, member_student_ids=[B], score=245)]})
    assert response.json() == {"created_count": 2, "contests_touched": 1}
    assert admin.post(commit, json={"items": [LAN, other]}).status_code == 400
    assert admin.get(PUBLIC).json()["summary"]["total"] == 2
    assert admin.post(url, data={"category": "gplt", "csv_text": conflict}).json()["errors"]
    option, = admin.get(ADMIN + "/contests").json()
    assert option["gplt_cutoff_nat1"] == 250
    path = f"{ADMIN}/contests/{option['id']}"
    assert admin.patch(path, json={"gplt_cutoff_nat2": 260}).status_code == 422
    updated = admin.patch(path, json={"gplt_cutoff_nat1": 260, "contest_month": "2026-09", "title": "新版"}).json()
    assert updated["year"] == 2026 and updated["gplt_cutoff_nat1"] == 260
    assert [a["score"] for a in updated["awards"]] == [245, 230]


def test_preview_file_limits_and_malformed_rows(admin):
    url = ADMIN + "/import/preview"
    for content, status in [(b"\xff", 400), (b"x" * (5 * 1024 * 1024 + 1), 413)]:
        response = admin.post(url, data={"category": "xcpc"}, files={"file": ("bad.csv", content)})
        assert response.status_code == status
    line = f"regional,区域赛,2026-10,gold,{A},Eagles,1,10,1,10,1,10"
    text = '\n'.join(['"incomplete', line.replace(A, "bad\x00id"), line.replace("1,10", "-1,10"), line])
    result = admin.post(url, data={"category": "xcpc", "csv_text": text}).json()
    assert [row["ok"] for row in result["rows"]] == [False, False, False, True]
    assert len(result["valid_items"]) == 1


def test_award_order_and_contest_identity_conflict(admin):
    first = create(admin, dict(XCPC, award_level="bronze", member_student_ids=[A]))
    second = create(admin, dict(XCPC, official_rank=7, member_student_ids=[B]))
    third = create(admin, dict(XCPC, official_rank=2, member_student_ids=[C]))
    contest, = admin.get(PUBLIC).json()["contests"]
    assert [a["id"] for a in contest["awards"]] == [third["id"], second["id"], first["id"]]
    other = create(admin, dict(XCPC, title="另一个比赛"))
    path = f"{ADMIN}/contests/{other['honor_contest_id']}"
    assert admin.patch(path, json={"title": XCPC["title"]}).status_code == 409
    assert admin.patch(path, json={"gplt_cutoff_nat1": 0}).status_code == 422
    assert len(admin.get(ADMIN + "/contests").json()) == 2
