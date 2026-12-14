"""Admin-only honor management and CSV imports."""

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app import honors_service as service, schemas as dto
from app.database import get_db
from app.deps import require_admin
from app.models import HonorAward, HonorContest

router = APIRouter(prefix="/api/admin/honors", tags=["admin"], dependencies=[Depends(require_admin)])
MAX_BYTES = 5 * 1024 * 1024


@router.get("/contests")
def contests(db: Session = Depends(get_db)) -> list[dto.HonorContestOption]:
    return service.contest_options(db)


@router.post("/awards", status_code=201)
def create_award(payload: dto.AdminHonorAwardCreate, db: Session = Depends(get_db)) -> dto.HonorAwardOut:
    award, = service.insert_awards(db, [payload])
    result = service.award_out(db, award)
    db.commit()
    return result


@router.patch("/contests/{contest_id}")
def edit_contest(
    contest_id: int, payload: dto.AdminHonorContestUpdate, db: Session = Depends(get_db)
) -> dto.HonorContestOut:
    contest = db.get(HonorContest, contest_id, with_for_update=True)
    if contest is None:
        raise HTTPException(404, "赛事不存在")
    changes = payload.model_dump(exclude_unset=True)
    if any(changes.get(k, "") is None for k in ("title", "contest_month")):
        raise HTTPException(422, "比赛名称和年月不能为空")
    for key, value in changes.items():
        setattr(contest, key, value)
    contest.year = int(contest.contest_month[:4])
    try:
        dto.HonorCutoffs.model_validate(contest, from_attributes=True).validate_cutoffs(contest.category)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "同名同月赛事已存在") from exc
    result = service.list_contests(db, contest_id=contest_id)[0]
    db.commit()
    return result


@router.delete("/awards/{award_id}", status_code=204)
def delete_award(award_id: int, db: Session = Depends(get_db)) -> None:
    contest = db.scalar(select(HonorContest).join(HonorContest.awards)
                        .where(HonorAward.id == award_id).with_for_update(of=HonorContest))
    award = db.get(HonorAward, award_id)
    if contest is None or award is None:
        raise HTTPException(404, "奖项不存在")
    db.delete(award)
    db.flush()
    if not db.scalar(select(HonorAward.id).where(HonorAward.honor_contest_id == contest.id).limit(1)):
        db.delete(contest)
    db.commit()


@router.post("/import/preview")
async def preview(
    category: str = Form(...), csv_text: str | None = Form(None),
    file: UploadFile | None = File(None), db: Session = Depends(get_db),
) -> dto.AdminHonorImportPreviewResponse:
    if file is not None:
        if csv_text:
            raise HTTPException(400, "请仅选择一种导入方式")
        data = await file.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise HTTPException(413, "文件不能超过 5 MB")
        try:
            csv_text = data.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise HTTPException(400, "请上传 UTF-8 编码的 CSV 文件") from exc
    if not csv_text or not csv_text.strip():
        raise HTTPException(400, "请提供 CSV 内容")
    return await run_in_threadpool(service.parse_honors_csv, category, csv_text, db)


@router.post("/import/commit", status_code=201)
def commit_import(
    payload: dto.AdminHonorBatchImportRequest, db: Session = Depends(get_db)
) -> dto.AdminHonorBatchImportResponse:
    created, touched = service.create_honor_awards_batch(db, payload.items)
    db.commit()
    return dto.AdminHonorBatchImportResponse(created_count=created, contests_touched=touched)
