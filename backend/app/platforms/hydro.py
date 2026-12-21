"""Read-only Hydro MongoDB adapter."""
from collections import Counter, defaultdict
from datetime import datetime
import re
from zoneinfo import ZoneInfo

from pymongo import MongoClient
from pymongo.errors import PyMongoError

from app.config import get_settings
from app.platforms.base import ExternalPlatformAdapter, PlatformRatingResult

CN = ZoneInfo("Asia/Shanghai")


def hydro_meta(domain, doc):
    pid = str(doc.get("pid") or doc["docId"])
    settings = get_settings()
    path = "" if domain == settings.hydro_default_domain else f"/d/{domain}"
    difficulty = doc.get("difficulty")
    return dict(problem_key=f"{domain}:{pid}", title=doc.get("title") or "",
                url=f"{settings.hydro_base_url.rstrip('/')}{path}/p/{pid}",
                tags=doc.get("tag") or [], official_difficulty=(
                    int(difficulty) if str(difficulty).isdigit() else None))


class HydroAdapter(ExternalPlatformAdapter):
    platform_name = "hydro"

    def __init__(self, db=None, client=None):
        self.client = None
        self.db = db
        settings = get_settings()
        if db is None:
            if client is None and settings.hydro_enabled and settings.hydro_mongo_uri:
                try:
                    client = self.client = MongoClient(settings.hydro_mongo_uri, serverSelectionTimeoutMS=5000)
                except (PyMongoError, ValueError):
                    return
            if client is not None:
                self.db = client.get_default_database(default="hydro")

    def close(self):
        if self.client is not None:
            self.client.close()

    def fetch_one(self, handle, include_history=True):
        if self.db is None:
            return PlatformRatingResult("hydro", handle, "error", error="USSTOJ sync unavailable")
        try:
            users = self.db["user"]
            user = users.find_one({"uname": handle}) or users.find_one(
                {"uname": {"$regex": "^" + re.escape(handle) + "$", "$options": "i"}})
            if not user:
                return PlatformRatingResult("hydro", handle, "not_found")
            return PlatformRatingResult("hydro", handle, "ok", canonical_handle=user["uname"],
                                        stats=self._stats(user["_id"]) if include_history else None)
        except (PyMongoError, ValueError, KeyError, TypeError):
            return PlatformRatingResult("hydro", handle, "error", error="USSTOJ read failed")

    def _stats(self, uid):
        domain = get_settings().hydro_default_domain
        records = self.db["record"]
        query = {"uid": uid, "domainId": domain}
        first = {r["_id"]: int(r["first_oid"].generation_time.timestamp()) for r in records.aggregate([
            {"$match": {**query, "status": 1}},
            {"$group": {"_id": "$pid", "first_oid": {"$min": "$_id"}}},
        ])}
        docs = {d["docId"]: d for d in self.db["document"].find(
            {"domainId": domain, "docType": 10, "docId": {"$in": list(first)}},
            {"docId": 1, "pid": 1, "title": 1, "tag": 1, "difficulty": 1})}
        items = {i: dict(**hydro_meta(domain, docs.get(i, {"docId": i})), first_ac_at=t)
                 for i, t in first.items()}
        daily, accepted = Counter(), defaultdict(set)
        ac = 0
        for row in records.find(query, {"status": 1, "pid": 1}):
            day = row["_id"].generation_time.astimezone(CN).date().isoformat()
            daily[day] += 1
            if row["status"] == 1 and row["pid"] in items:
                ac += 1
                accepted[day].add(items[row["pid"]]["problem_key"])
        now = datetime.now(CN).timestamp()
        return dict(total_solved=len(items), total_submissions=sum(daily.values()), ac_submissions=ac,
                    daily_sub=dict(daily), daily_ac={k: len(v) for k, v in accepted.items()},
                    daily_ac_problems={k: sorted(v) for k, v in accepted.items()},
                    solved_7d=sum(t >= now - 604800 for t in first.values()),
                    solved_30d=sum(t >= now - 2592000 for t in first.values()),
                    solved_items=list(items.values()),
                    solved_problems={m["problem_key"]: [m["first_ac_at"], m["official_difficulty"], m["tags"]]
                                     for m in items.values()})


def lookup_hydro_problem(pid_or_key: str) -> dict | None:
    domain, _, pid = pid_or_key.rpartition(":")
    domain = domain or get_settings().hydro_default_domain
    adapter = HydroAdapter()
    try:
        if adapter.db is None:
            return None
        query = {"domainId": domain, "docType": 10, "pid": pid}
        if pid.isdigit():
            query.pop("pid")
            query["docId"] = int(pid)
        doc = adapter.db["document"].find_one(query)
        return hydro_meta(domain, doc) if doc else None
    except PyMongoError:
        return None
    finally:
        adapter.close()
