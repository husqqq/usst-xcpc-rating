"""Tests for DOMjudge, Excel/CSV, and Canonical Contest JSON v1 importers."""

from __future__ import annotations

from datetime import datetime, timezone
import io
import json

from openpyxl import Workbook
import pytest

from app.importers import ImportOptions, get_importer


def test_domjudge_json_importer_maps_student_ids_and_filters_zero_submissions() -> None:
    scoreboard = {
        "rows": [
            {
                "rank": 1,
                "team_id": "10",
                "score": {"num_solved": 5, "total_time": 320},
                "problems": [{"problem_id": "A", "num_judged": 1, "solved": True}],
            },
            {
                "rank": 2,
                "team_id": "11",
                "score": {"num_solved": 4, "total_time": 180000},  # >100000 => seconds -> 3000 min
                "problems": [{"problem_id": "A", "num_judged": 2, "solved": True}],
            },
            {
                "rank": 3,
                "team_id": "12",
                "score": {"num_solved": 0, "total_time": 0},
                "problems": [{"problem_id": "A", "num_judged": 0, "num_pending": 0, "solved": False}],
            },
            {
                "rank": 1,
                "team_id": "13",
                "score": {"num_solved": 6, "total_time": 200},
                "problems": [{"problem_id": "A", "num_judged": 1, "solved": True}],
            },
        ]
    }
    teams = [
        {"id": "10", "icpc_id": "202601001", "display_name": "张三", "group_ids": ["3"]},
        {"id": "11", "name": "202601002_李四", "group_ids": ["3"]},
        {"id": "12", "icpc_id": "202601003", "display_name": "缺考同学", "group_ids": ["3"]},
        {"id": "13", "icpc_id": "202601099", "display_name": "学长打星", "group_ids": ["5"]},
    ]
    groups = [
        {"id": "3", "name": "Participants", "hidden": False},
        {"id": "5", "name": "Observer", "hidden": True},
    ]

    opts = ImportOptions(
        contest_id="2026-10-18-dj1",
        title="DOMjudge Test #1",
        contest_time=datetime(2026, 10, 18, 6, 0, tzinfo=timezone.utc),
        exclude_zero_submissions=True,
        teams_bytes=json.dumps(teams).encode("utf-8"),
        groups_bytes=json.dumps(groups).encode("utf-8"),
    )
    payload = get_importer("domjudge").parse(
        json.dumps(scoreboard).encode("utf-8"), "scoreboard.json", opts
    )

    sids = [s.student_id for s in payload.standings]
    assert "202601003" not in sids  # zero-submission excluded
    by_sid = {s.student_id: s for s in payload.standings}
    assert by_sid["202601001"].rank == 1
    assert by_sid["202601001"].is_rated is True
    assert by_sid["202601002"].penalty == 3000  # converted from seconds
    assert by_sid["202601099"].is_rated is False  # hidden/Observer group


def test_excel_importer_handles_chinese_headers_float_student_id_and_ties() -> None:
    wb = Workbook()
    ws = wb.active
    ws.append(["学号", "姓名", "过题数", "罚时", "是否计分"])
    ws.append([202601001.0, "张三", 5, "05:20:00", "是"])
    ws.append([202601002.0, "李四", 4, 300, "是"])
    ws.append([202601003.0, "王五", 4, 300, "是"])
    ws.append([202601004.0, "赵六", 2, 120, "是"])
    ws.append(["合计", "", 15, "", ""])  # summary row should be skipped

    buf = io.BytesIO()
    wb.save(buf)

    opts = ImportOptions(
        contest_id="2026-10-25-ex1",
        title="Excel Test #1",
        contest_time=datetime(2026, 10, 25, 6, 0, tzinfo=timezone.utc),
    )
    payload = get_importer("excel").parse(buf.getvalue(), "round1.xlsx", opts)
    by_sid = {s.student_id: s for s in payload.standings}

    assert set(by_sid.keys()) == {"202601001", "202601002", "202601003", "202601004"}
    assert by_sid["202601001"].penalty == 320  # 5*60 + 20
    assert by_sid["202601001"].rank == 1
    assert by_sid["202601002"].rank == 2
    assert by_sid["202601003"].rank == 2  # tie!
    assert by_sid["202601004"].rank == 4  # skips 3!


def test_csv_importer_rejects_duplicate_student_id() -> None:
    csv_bytes = (
        "\ufeffstudent_id,name,solved,penalty\n"
        "202601001,张三,4,200\n"
        "202601001,张三重复,3,150\n"
    ).encode("utf-8")
    opts = ImportOptions(
        contest_id="dup-test",
        title="Dup Test",
        contest_time=datetime(2026, 10, 25, 6, 0, tzinfo=timezone.utc),
    )
    with pytest.raises(ValueError, match="Duplicate student_id"):
        get_importer("csv").parse(csv_bytes, "dup.csv", opts)


def test_ioi_importer_ranks_by_score_and_handles_decimals_and_ties() -> None:
    csv_bytes = (
        "\ufeff学号,姓名,总分,耗时\n"
        "202601001,张三,400,190\n"
        "202601002,李四,350.5,0\n"
        "202601003,王五,350.5,0\n"
        "202601004,赵六,210,120\n"
    ).encode("utf-8")
    opts = ImportOptions(
        contest_id="2026-11-01-ioi",
        title="天梯赛模拟 IOI",
        contest_time=datetime(2026, 11, 1, 6, 0, tzinfo=timezone.utc),
    )
    payload = get_importer("ioi").parse(csv_bytes, "ioi.csv", opts)
    assert payload.scoring_mode == "ioi"
    by_sid = {s.student_id: s for s in payload.standings}
    assert by_sid["202601001"].rank == 1 and by_sid["202601001"].score == 400.0
    assert by_sid["202601002"].rank == 2 and by_sid["202601002"].score == 350.5
    assert by_sid["202601003"].rank == 2  # tied identical score
    assert by_sid["202601004"].rank == 4


def test_award_importer_orders_national_provincial_and_gold_silver_bronze_tiers() -> None:
    csv_bytes = (
        "\ufeff学号,姓名,奖项\n"
        "202601001,张三,国一\n"
        "202601002,李四,省一\n"
        "202601003,王五,省一\n"
        "202601004,赵六,省二\n"
        "202601005,孙七,未获奖\n"
    ).encode("utf-8")
    opts = ImportOptions(
        contest_id="2026-11-10-lanqiao",
        title="蓝桥杯国省赛",
        contest_time=datetime(2026, 11, 10, 6, 0, tzinfo=timezone.utc),
        weight=0.8,
    )
    payload = get_importer("award").parse(csv_bytes, "awards.csv", opts)
    assert payload.scoring_mode == "award"
    by_sid = {s.student_id: s for s in payload.standings}
    # 国一(1) < 省一(2, 2) < 省二(4) < 未获奖(5)
    assert by_sid["202601001"].rank == 1 and by_sid["202601001"].award == "国一"
    assert by_sid["202601002"].rank == 2 and by_sid["202601003"].rank == 2
    assert by_sid["202601004"].rank == 4
    assert by_sid["202601005"].rank == 5



@pytest.mark.parametrize("token", ["false", "0", "no", "off", "", "true", "1", "yes", "on"])
def test_canonical_boolean_flags_and_explicit_rank(token):
    data = {
        "contest_time": "2026-01-01T00:00:00Z", "is_rated": token, "rank_mode": "explicit",
        "standings": [
            {"student_id": "a", "rank": 2}, {"student_id": "b", "rank": 1},
            {"student_id": "c", "rank": 3, "is_rated": token},
        ],
    }
    result = get_importer("canonical_json").parse(json.dumps(data).encode(), "x.json", ImportOptions())
    expected = token in {"true", "1", "yes", "on"}
    assert result.is_rated is expected
    assert result.standings[-1].is_rated is expected
    assert result.rank_mode == "explicit"
    assert [(r.student_id, r.rank) for r in result.standings[:2]] == [("b", 1), ("a", 2)]


@pytest.mark.parametrize("field", ["solved", "penalty", "rank", "score", "is_rated"])
@pytest.mark.parametrize("value", [None, "invalid"])
def test_canonical_rejects_invalid_values_with_row_and_field(field, value):
    data = {"standings": [{"student_id": "a", field: value}]}
    with pytest.raises(ValueError, match=f"第 1 行 {field}"):
        get_importer("canonical_json").parse(json.dumps(data).encode(), "x.json", ImportOptions())


def test_award_specific_aliases_precede_generic_prizes():
    labels = ["国家级一等奖", "省级一等奖", "蓝桥杯省级一等奖", "省一", "市一", "校一", "比赛校级一等奖"]
    csv = "student_id,award\n" + "".join(f"{i},{label}\n" for i, label in enumerate(labels, 1))
    result = get_importer("award").parse(csv.encode(), "award.csv", ImportOptions())
    assert result.rank_mode == "explicit"
    assert {r.award: r.rank for r in result.standings} == dict(zip(labels, [1, 2, 2, 2, 2, 6, 6]))


def test_domjudge_tsv_hidden_and_excluded_teams():
    teams = [{"id": "1"}, {"id": "2", "hidden": True}, {"id": "3", "group_ids": [7]},
             {"id": "4", "group_ids": ["8"]}, {"id": "5", "name": "*star"}]
    options = ImportOptions(
        teams_bytes=json.dumps(teams).encode(), groups_bytes=b'[{"id":"7","hidden":true}]',
        exclude_groups={"8"}, use_explicit_rank=True,
    )
    raw = "".join(f"{i}\t{i}\t-\t1\t5\n" for i in range(1, 6))
    result = get_importer("domjudge").parse(raw.encode(), "results.tsv", options)
    assert result.rank_mode == "explicit"
    assert [r.is_rated for r in result.standings] == [True, False, False, False, False]


@pytest.mark.parametrize("fmt,column,value", [
    ("csv", "solved", "4"), ("ioi", "score", "91.5"), ("award", "award", "金奖"),
])
def test_mixed_name_and_id_rows(fmt, column, value):
    csv = f"学号,姓名,{column}\n,小明,{value}\n  ,小明,{value}\n123,,{value}\n,总计,0\n合计,小明,0\n,,0"
    result = get_importer(fmt).parse(csv.encode(), "mixed.csv", ImportOptions())
    assert [(r.row_key, r.student_id) for r in result.standings] == [
        ("row:1", None), ("row:2", None), ("sid:123", "123"),
    ]
    assert all(r.rank == 1 for r in result.standings)


def test_canonical_name_only_keys_and_bindings():
    data = {
        "contest_time": "2026-09-01T12:00:00Z",
        "standings": [{"name": "A", "student_id": " "}, {"name": "B", "row_key": "row:1"}],
        "row_bindings": {"row:1": None},
    }

    def parse():
        return get_importer("canonical_json").parse(json.dumps(data).encode(), "test.json", ImportOptions())

    result = parse()
    assert result.standings[0].student_id is None
    assert result.standings[0].row_key != "row:1"
    assert result.standings[1].row_key == "row:1"
    assert result.row_bindings == data["row_bindings"]
    data["standings"][0]["row_key"] = "row:1"
    with pytest.raises(ValueError, match="Duplicate row_key"):
        parse()
    data["standings"] = [{"name": "  ", "student_id": " "}]
    with pytest.raises(ValueError):
        parse()
