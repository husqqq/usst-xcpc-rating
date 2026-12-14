"""Unit tests for EbTech/Elo-MMR (SimpleEloMMR) mathematical invariants."""

from __future__ import annotations

from app.rating import ContestReplayInput, ContestStandingInput, EloMMRAlgorithm


def test_initial_1400_no_smoothing_and_incentive_compatibility() -> None:
    algo = EloMMRAlgorithm(initial_rating=1400)
    contest = ContestReplayInput(
        contest_id=1,
        timestamp_seconds=1_700_000_000,
        weight=1.0,
        standings=[
            ContestStandingInput(user_id=1, rank=1),
            ContestStandingInput(user_id=2, rank=2),
            ContestStandingInput(user_id=3, rank=3),
            ContestStandingInput(user_id=4, rank=4),
        ],
    )
    changes = algo.replay_season([contest])
    by_uid = {c.user_id: c for c in changes}

    # Everyone starts strictly at 1400 (no newcomer smoothing!)
    for uid in (1, 2, 3, 4):
        assert by_uid[uid].old_rating == 1400

    # Strict incentive compatibility: better rank -> strictly higher new rating
    assert by_uid[1].new_rating > by_uid[2].new_rating > by_uid[3].new_rating > by_uid[4].new_rating
    assert by_uid[1].delta > 0
    assert by_uid[4].delta < 0


def test_exact_tie_symmetry() -> None:
    algo = EloMMRAlgorithm(initial_rating=1400, config={"split_ties": True})
    contest = ContestReplayInput(
        contest_id=1,
        timestamp_seconds=1_700_000_000,
        weight=1.0,
        standings=[
            ContestStandingInput(user_id=1, rank=1),
            ContestStandingInput(user_id=2, rank=2),
            ContestStandingInput(user_id=3, rank=2),
            ContestStandingInput(user_id=4, rank=4),
        ],
    )
    changes = algo.replay_season([contest])
    by_uid = {c.user_id: c for c in changes}
    assert by_uid[2].new_rating == by_uid[3].new_rating
    assert by_uid[2].delta == by_uid[3].delta
    assert by_uid[2].perf_rating == by_uid[3].perf_rating


def test_outcome_free_all_tied_contest_is_skipped() -> None:
    algo = EloMMRAlgorithm(initial_rating=1400)
    contest = ContestReplayInput(
        contest_id=1,
        timestamp_seconds=1_700_000_000,
        weight=1.0,
        standings=[
            ContestStandingInput(user_id=1, rank=1),
            ContestStandingInput(user_id=2, rank=1),
            ContestStandingInput(user_id=3, rank=1),
        ],
    )
    assert algo.replay_season([contest]) == []


def test_multi_contest_replay_is_deterministic_and_robust() -> None:
    algo = EloMMRAlgorithm(initial_rating=1400)
    c1 = ContestReplayInput(
        contest_id=1,
        timestamp_seconds=1_700_000_000,
        weight=1.0,
        standings=[
            ContestStandingInput(user_id=1, rank=1),
            ContestStandingInput(user_id=2, rank=2),
            ContestStandingInput(user_id=3, rank=3),
            ContestStandingInput(user_id=4, rank=4),
        ],
    )
    c2 = ContestReplayInput(
        contest_id=2,
        timestamp_seconds=1_700_604_800,
        weight=1.0,
        standings=[
            ContestStandingInput(user_id=1, rank=1),
            ContestStandingInput(user_id=2, rank=2),
            ContestStandingInput(user_id=3, rank=3),
            ContestStandingInput(user_id=4, rank=4),
        ],
    )
    r1 = algo.replay_season([c1, c2])
    r2 = algo.replay_season([c1, c2])
    assert r1 == r2
    c2_by_uid = {c.user_id: c for c in r1 if c.contest_id == 2}
    # User 1 won twice consecutively so rating keeps climbing and sigma shrinks
    c1_u1 = [c for c in r1 if c.contest_id == 1 and c.user_id == 1][0]
    assert c2_by_uid[1].new_rating > c1_u1.new_rating
    assert c2_by_uid[1].sig_after < c1_u1.sig_after


def test_award_censored_tier_never_penalizes_top_player_in_large_tie() -> None:
    """In an award-only contest (e.g. 蓝桥杯 where top 10 all get 省一), the #1 veteran
    must NEVER lose rating just because within-tier ordering is unobserved!"""
    algo = EloMMRAlgorithm(initial_rating=1400)

    # First build a strong gap via 3 normal ICPC contests so user 1 is far above the pack (~1950+)
    setup_contests = [
        ContestReplayInput(
            contest_id=cid,
            timestamp_seconds=1_700_000_000 + cid * 86400,
            weight=1.0,
            scoring_mode="icpc",
            standings=[ContestStandingInput(user_id=uid, rank=uid) for uid in range(1, 21)],
        )
        for cid in range(1, 4)
    ]

    # Now hold a Lanqiao award-only contest: users 1..10 all get 省一 (rank 1),
    # users 11..15 get 省二 (rank 2), users 16..20 get 未获奖 (rank 3).
    award_contest = ContestReplayInput(
        contest_id=4,
        timestamp_seconds=1_700_500_000,
        weight=0.8,
        scoring_mode="award",
        standings=(
            [ContestStandingInput(user_id=uid, rank=1) for uid in range(1, 11)]
            + [ContestStandingInput(user_id=uid, rank=2) for uid in range(11, 16)]
            + [ContestStandingInput(user_id=uid, rank=3) for uid in range(16, 21)]
        ),
    )

    changes = algo.replay_season([*setup_contests, award_contest])
    c4 = {c.user_id: c for c in changes if c.contest_id == 4}

    # #1 veteran (highest rating) getting 省一 MUST NOT lose rating!
    assert c4[1].old_rating > 1800
    assert c4[1].delta >= 0
    # Lower-rated player who also got 省一 gains strictly more than #1
    assert c4[10].delta > c4[1].delta
    # Everyone in the bottom tier (未获奖) has delta <= 0
    for uid in range(16, 21):
        assert c4[uid].delta <= 0

