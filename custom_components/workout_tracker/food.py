"""Food: meals with calories, protein, carbs, fat and fiber.

A meal is a photo and/or a short description. An AI (Home Assistant's AI Task,
e.g. Google Gemini) turns it into a list of items with amounts, which you check
before saving. Photos are deleted after PHOTO_DAYS; the numbers stay.

Plain functions (run in the executor) plus FoodMixin for the Tracker.
"""

from __future__ import annotations

import json
import logging
import os
import re
import uuid
from datetime import date, datetime, timedelta

from .core import _connect, _today

_LOGGER = logging.getLogger(__name__)

SCHEMA = """
CREATE TABLE IF NOT EXISTS meals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    day TEXT NOT NULL,
    slot TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    photo TEXT,
    items TEXT NOT NULL,
    kcal REAL NOT NULL DEFAULT 0,
    protein REAL NOT NULL DEFAULT 0,
    carbs REAL NOT NULL DEFAULT 0,
    fat REAL NOT NULL DEFAULT 0,
    fiber REAL NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'manual',
    comment TEXT
);
CREATE INDEX IF NOT EXISTS idx_meals_day ON meals(day);
"""

NUTRIENTS = ("kcal", "protein", "carbs", "fat", "fiber")
SLOTS = ("breakfast", "lunch", "dinner", "snack")
PHOTO_DAYS = 90
MAX_PHOTO_BYTES = 6 * 1024 * 1024


def _con(db_path):
    con = _connect(db_path)
    con.executescript(SCHEMA)
    return con


def slot_for(hour):
    """A sensible meal slot for the time of day."""
    if 4 <= hour < 11:
        return "breakfast"
    if 11 <= hour < 15:
        return "lunch"
    if 17 <= hour < 22:
        return "dinner"
    return "snack"


def _num(v, hi=10000):
    try:
        x = float(str(v).replace(",", ".").strip()) if v not in (None, "") else 0.0
    except (TypeError, ValueError):
        return 0.0
    return round(max(0.0, min(x, hi)), 1)


def clean_items(items):
    """Keep only usable items: a name, an amount, and five numbers each."""
    out = []
    for it in items or []:
        if not isinstance(it, dict):
            continue
        name = " ".join(str(it.get("name") or "").split())[:80]
        if not name:
            continue
        row = {"name": name, "amount": " ".join(str(it.get("amount") or "").split())[:60]}
        for k in NUTRIENTS:
            row[k] = _num(it.get(k), 5000 if k == "kcal" else 1000)
        out.append(row)
    return out[:40]


def totals(items):
    return {k: round(sum(i[k] for i in items), 1) for k in NUTRIENTS}


def save_meal(db_path, items, title="", description="", slot=None, day=None, photo=None,
              source="manual", meal_id=None, now=None):
    items = clean_items(items)
    if not items:
        raise ValueError("a meal needs at least one item")
    now = now or datetime.now()
    slot = slot if slot in SLOTS else slot_for(now.hour)
    title = " ".join(str(title or "").split())[:80] or ", ".join(i["name"] for i in items[:3])[:80]
    description = str(description or "").strip()[:500]
    t = totals(items)
    con = _con(db_path)
    with con:
        if meal_id:
            con.execute(
                "UPDATE meals SET slot=?, title=?, description=?, items=?, kcal=?, protein=?, carbs=?, fat=?, fiber=? "
                "WHERE id=?", (slot, title, description, json.dumps(items), *[t[k] for k in NUTRIENTS], int(meal_id)))
            mid = int(meal_id)
        else:
            cur = con.execute(
                "INSERT INTO meals(ts, day, slot, title, description, photo, items, kcal, protein, carbs, fat, fiber, source) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (now.isoformat(timespec="seconds"), _today(day), slot, title, description, photo or None,
                 json.dumps(items), *[t[k] for k in NUTRIENTS], source))
            mid = cur.lastrowid
    con.close()
    return mid


def delete_meal(db_path, meal_id):
    """Delete a meal; returns its photo file name (to delete too), if any."""
    con = _con(db_path)
    row = con.execute("SELECT photo FROM meals WHERE id = ?", (int(meal_id),)).fetchone()
    with con:
        con.execute("DELETE FROM meals WHERE id = ?", (int(meal_id),))
    con.close()
    return row["photo"] if row else None


def set_comment(db_path, meal_id, comment):
    con = _con(db_path)
    with con:
        con.execute("UPDATE meals SET comment = ? WHERE id = ?", (comment, int(meal_id)))
    con.close()


def old_photos(db_path, today=None, keep_days=PHOTO_DAYS):
    """Forget photos older than keep_days; returns their file names to delete."""
    cutoff = (date.fromisoformat(_today(today)) - timedelta(days=keep_days)).isoformat()
    con = _con(db_path)
    rows = con.execute("SELECT id, photo FROM meals WHERE photo IS NOT NULL AND day < ?", (cutoff,)).fetchall()
    with con:
        con.execute("UPDATE meals SET photo = NULL WHERE photo IS NOT NULL AND day < ?", (cutoff,))
    con.close()
    return [r["photo"] for r in rows]


def _meal(r):
    d = dict(r)
    d["items"] = json.loads(d["items"] or "[]")
    return d


def food_part(db_path, targets=None, today=None, days=14):
    """Meals of the last `days` days, daily totals, targets and meals to repeat."""
    day = _today(today)
    d0 = date.fromisoformat(day)
    start = (d0 - timedelta(days=days - 1)).isoformat()
    con = _con(db_path)
    rows = [_meal(r) for r in con.execute(
        "SELECT * FROM meals WHERE day >= ? AND day <= ? ORDER BY day DESC, ts", (start, day)).fetchall()]
    recent_rows = con.execute(
        "SELECT * FROM meals WHERE day >= ? ORDER BY ts DESC LIMIT 200",
        ((d0 - timedelta(days=60)).isoformat(),)).fetchall()
    con.close()
    by_day = []
    for i in range(days):
        dd = (d0 - timedelta(days=i)).isoformat()
        meals = [m for m in rows if m["day"] == dd]
        by_day.append({"day": dd, "meals": meals,
                       "totals": {k: round(sum(m[k] for m in meals), 1) for k in NUTRIENTS}})
    # meals to repeat: most recent first, one per title
    seen, recent = set(), []
    for r in recent_rows:
        m = _meal(r)
        key = m["title"].strip().lower()
        if key in seen:
            continue
        seen.add(key)
        recent.append({"title": m["title"], "slot": m["slot"], "items": m["items"], "kcal": m["kcal"],
                       "description": m["description"]})
        if len(recent) >= 12:
            break
    logged = [d for d in by_day[1:8] if d["meals"]]
    avg7 = {k: round(sum(d["totals"][k] for d in logged) / len(logged)) for k in NUTRIENTS} if logged else None
    return {"days": by_day, "targets": clean_targets(targets), "recent": recent, "avg7": avg7,
            "avg7_days": len(logged), "photo_days": PHOTO_DAYS}


def clean_targets(t):
    t = t if isinstance(t, dict) else {}
    out = {}
    for k in NUTRIENTS:
        v = _num(t.get(k), 10000)
        out[k] = v or None
    return out


# ---------------------------------------------------------------------------
# AI: estimating a meal and commenting on it
# ---------------------------------------------------------------------------

def estimate_prompt(description, has_photo, lang="en"):
    dutch = str(lang or "").lower().startswith("nl")
    seen = "Look at the photo of the meal" if has_photo else "There is no photo"
    desc = description.strip() or "(none)"
    return (
        "You estimate the nutrition of one meal for a calorie tracker.\n"
        f"{seen}. What the person wrote about it: \"{desc}\". Trust the description over the photo "
        "for what the food is and how much there is.\n"
        "List each food or drink separately with a realistic amount. Count cooking oil, butter, ghee, "
        "cream, sauces, dressings and sugary drinks: they are easy to miss and photo estimates are usually "
        "too low, so don't underestimate. When an amount is unclear, use a normal home portion.\n"
        "Reply with JSON only, no other text:\n"
        '{"title": "short name for the meal", "items": [{"name": "food", "amount": "e.g. 2 pieces (80 g)", '
        '"kcal": 0, "protein": 0, "carbs": 0, "fat": 0, "fiber": 0}], '
        '"note": "one short sentence on what was hard to judge, or empty"}\n'
        "kcal in kilocalories, the others in grams, plain numbers."
        + (" Write the title, names, amounts and note in Dutch." if dutch else "")
    )


def parse_estimate(data):
    """The AI's answer (a dict, or text holding JSON) -> {"title", "items", "note"}."""
    obj = data
    if isinstance(data, str):
        text = data.strip()
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.S)
        m = re.search(r"\{.*\}", text, flags=re.S)
        if not m:
            raise ValueError("the AI didn't return any numbers")
        obj = json.loads(m.group(0))
    if isinstance(obj, list):
        obj = {"items": obj}
    if not isinstance(obj, dict):
        raise ValueError("the AI's answer couldn't be read")
    items = clean_items(obj.get("items"))
    if not items:
        raise ValueError("the AI didn't recognise any food")
    return {"title": " ".join(str(obj.get("title") or "").split())[:80],
            "items": items, "note": " ".join(str(obj.get("note") or "").split())[:200]}


VOICES = {
    "normal": "friendly and plain",
    "rocky": "Rocky, the alien engineer from Project Hail Mary: short broken English, says 'question?' "
             "at the end of questions, 'amaze', 'good good good', calls the person friend",
    "roast": "a sharp but warm roaster who teases the food choice with dry humour",
    "butler": "a medieval castle steward: formal, old-fashioned and drily witty, addresses the person as my lord",
}


def comment_prompt(meal, day_totals, targets, lang="en"):
    dutch = str(lang or "").lower().startswith("nl")
    t = targets or {}

    def vs(k, unit):
        return f"{round(day_totals[k])}{unit}" + (f" of {round(t[k])}{unit} target" if t.get(k) else "")
    voices = "\n".join(f'- "{k}": {v}' for k, v in VOICES.items())
    return (
        "Someone just logged a meal in their food tracker. Write one short remark about it (at most 25 words) "
        "in each of these voices:\n" + voices + "\n"
        f"Meal: {meal['title']} - {round(meal['kcal'])} kcal, {round(meal['protein'])} g protein, "
        f"{round(meal['fiber'])} g fiber.\n"
        f"Today so far: {vs('kcal', ' kcal')}, protein {vs('protein', ' g')}, fiber {vs('fiber', ' g')}.\n"
        "Comment on the food or on the day's numbers (protein, fiber, how much is left). Never comment on "
        "the person's body or weight, never shame, no medical advice.\n"
        'Reply with JSON only: {"normal": "...", "rocky": "...", "roast": "...", "butler": "..."}'
        + (" Write all four in Dutch." if dutch else "")
    )


def parse_comment(data):
    obj = data
    if isinstance(data, str):
        m = re.search(r"\{.*\}", data, flags=re.S)
        if not m:
            return {"normal": data.strip()[:300]} if data.strip() else None
        try:
            obj = json.loads(m.group(0))
        except ValueError:
            return None
    if not isinstance(obj, dict):
        return None
    out = {k: " ".join(str(obj.get(k) or "").split())[:300] for k in VOICES}
    return out if out.get("normal") else None


class FoodMixin:
    """Food features for Tracker (see tracker.py)."""

    @property
    def food_targets(self):
        return clean_targets(self.prefs.get("food_targets"))

    @property
    def food_ai(self):
        """The AI Task for photos: the one picked, else one that can see pictures."""
        return self.prefs.get("food_ai") or self.food_ai_auto

    @property
    def food_ai_auto(self):
        fn = getattr(self.host, "entity_ids", None)
        ids = sorted(fn("ai_task")) if fn else []
        for word in ("gemini", "google", "openai", "gpt", "claude", "anthropic"):
            hit = next((e for e in ids if word in e.lower()), None)
            if hit:
                return hit
        return None

    @property
    def food_comments(self):
        return bool(self.prefs.get("food_comments", True))

    def _photo_dir(self):
        fn = getattr(self.host, "media_dir", None)
        base = fn() if fn else os.path.join(os.path.dirname(self.db), "media")
        return os.path.join(base, "workout_tracker", self.user_id or "owner")

    def photo_path(self, name):
        if not re.fullmatch(r"[0-9a-f]{32}\.(jpg|png|webp)", str(name or "")):
            return None
        return os.path.join(self._photo_dir(), name)

    async def food_part_data(self):
        o = await self.run(food_part, self.db, self.food_targets)
        o["ai"] = self.prefs.get("food_ai") or None
        o["ai_auto"] = self.food_ai_auto
        o["comments"] = self.food_comments
        o["ai_ready"] = bool(self.host.has_service("ai_task", "generate_data"))
        return o

    async def food_photo_save(self, data: bytes, ext="jpg"):
        """Store an uploaded photo; returns its file name."""
        if len(data) > MAX_PHOTO_BYTES:
            raise ValueError("photo is too big")
        if data[:3] == b"\xff\xd8\xff":
            ext = "jpg"
        elif data[:8] == b"\x89PNG\r\n\x1a\n":
            ext = "png"
        elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            ext = "webp"
        else:
            raise ValueError("not a photo")
        name = f"{uuid.uuid4().hex}.{ext}"
        folder = self._photo_dir()

        def write():
            os.makedirs(folder, exist_ok=True)
            with open(os.path.join(folder, name), "wb") as f:
                f.write(data)
        await self.run(write)
        return name

    async def _remove_photos(self, names):
        paths = [p for p in (self.photo_path(n) for n in names if n) if p]

        def rm():
            for p in paths:
                try:
                    os.remove(p)
                except OSError:
                    pass
        if paths:
            await self.run(rm)

    async def _ai(self, task_name, instructions, attachments=None):
        data = {"task_name": task_name, "instructions": instructions}
        if self.food_ai:
            data["entity_id"] = self.food_ai
        if attachments:
            data["attachments"] = attachments
        res = await self.host.ai_task(data)
        return (res or {}).get("data")

    async def food_estimate(self, description="", photo=None):
        """Ask the AI what's in the meal. Returns {"title", "items", "note"}; nothing is saved."""
        description = str(description or "").strip()
        path = self.photo_path(photo) if photo else None
        if not description and not path:
            raise ValueError("add a photo or a description")
        attachments = None
        if path:
            ext = path.rsplit(".", 1)[-1]
            attachments = [{"media_content_id": f"media-source://media_source/local/workout_tracker/"
                                                f"{self.user_id or 'owner'}/{photo}",
                            "media_content_type": {"jpg": "image/jpeg"}.get(ext, f"image/{ext}")}]
        answer = await self._ai("food estimate", estimate_prompt(description, bool(path), self.lang), attachments)
        return parse_estimate(answer)

    async def food_save(self, items, title="", description="", slot=None, day=None, photo=None,
                        source="manual", meal_id=None):
        d = str(day or "").strip() or None
        if d and date.fromisoformat(d) > date.today():
            raise ValueError("can't log food for a future day")
        if photo and not self.photo_path(photo):
            photo = None
        mid = await self.run(save_meal, self.db, items, title, description, slot, d, photo, source, meal_id)
        await self.publish(("food",))
        if not meal_id and self.food_comments and self.host.has_service("ai_task", "generate_data"):
            self.host.background(self._food_comment(mid))
        return mid

    async def food_delete(self, meal_id):
        photo = await self.run(delete_meal, self.db, int(meal_id))
        await self._remove_photos([photo])
        await self.publish(("food",))

    async def food_settings(self, targets=None, ai=None, comments=None):
        from .core import set_pref
        if targets is not None:
            t = clean_targets(targets)
            await self.run(set_pref, self.db, "food_targets", t)
            self.prefs["food_targets"] = t
        if ai is not None:
            await self.run(set_pref, self.db, "food_ai", str(ai) or None)
            self.prefs["food_ai"] = str(ai) or None
        if comments is not None:
            on = comments if isinstance(comments, bool) else str(comments).lower() in ("1", "true", "on", "yes")
            await self.run(set_pref, self.db, "food_comments", on)
            self.prefs["food_comments"] = on
        await self.publish(("food",))

    async def food_prune(self, today=None):
        names = await self.run(old_photos, self.db, today)
        await self._remove_photos(names)
        if names:
            await self.publish(("food",))

    async def _food_comment(self, meal_id):
        """A remark on the meal, in the house personality, to the phone."""
        try:
            part = await self.run(food_part, self.db, self.food_targets, None, 1)
            meals = part["days"][0]["meals"]
            meal = next((m for m in meals if m["id"] == meal_id), None)
            if not meal:
                return
            answer = await self._ai("food comment", comment_prompt(meal, part["days"][0]["totals"],
                                                                   part["targets"], self.lang))
            c = parse_comment(answer)
            if not c:
                return
            await self.run(set_comment, self.db, meal_id, c["normal"])
            title = f"{meal['title']}: {round(meal['kcal'])} kcal"
            if self.host.has_service("script", "say"):
                lines = {k: [c[k]] for k in ("rocky", "roast", "butler") if c.get(k)}
                await self.host.call_service("script", "say", {"message": c["normal"], "lines": lines,
                                                               "to": "phone", "title": title})
            else:
                await self.notify_(title, c["normal"], {"tag": "workout-food", "url": "/workout?tab=food"})
            await self.publish(("food",))
        except Exception as err:  # noqa: BLE001 - a remark is a nice-to-have
            _LOGGER.warning("workout_tracker: meal comment failed: %s", err)
