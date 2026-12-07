"""Food: meals, targets, AI estimates, comments and photo clean-up."""
import asyncio
import json
import os
import sys
import tempfile
import types
import unittest
from datetime import date, datetime, timedelta

HERE = os.path.dirname(__file__)
sys.path.insert(0, HERE)
if "workout_tracker" not in sys.modules:
    pkg = types.ModuleType("workout_tracker")
    pkg.__path__ = [os.path.join(HERE, "..", "custom_components", "workout_tracker")]
    sys.modules["workout_tracker"] = pkg
from test_tracker import FakeHost  # noqa: E402
from workout_tracker import food as fd  # noqa: E402
from workout_tracker.tracker import Tracker  # noqa: E402

CFG = os.path.join(HERE, "..", "custom_components", "workout_tracker", "exercises.yaml")
JPEG = b"\xff\xd8\xff\xe0" + b"0" * 100

ITEMS = [{"name": "Roti", "amount": "2 pieces", "kcal": 240, "protein": 8, "carbs": 44, "fat": 4, "fiber": 6},
         {"name": "Dal", "amount": "1 bowl", "kcal": "180", "protein": 11, "carbs": 24, "fat": "5,5", "fiber": 7}]


class AIHost(FakeHost):
    def __init__(self, answers, **kw):
        super().__init__(**kw)
        self.answers, self.ai_calls, self.bg = list(answers), [], []
        self.folder = tempfile.mkdtemp()

    def media_dir(self):
        return self.folder

    async def ai_task(self, data):
        self.ai_calls.append(data)
        return {"data": self.answers.pop(0)}

    def background(self, coro):
        self.bg.append(coro)


LOOP = asyncio.new_event_loop()


def run(c):
    return LOOP.run_until_complete(c)


class FoodFunctionsTest(unittest.TestCase):
    def setUp(self):
        self.db = os.path.join(tempfile.mkdtemp(), "w.db")

    def test_save_totals_and_part(self):
        mid = fd.save_meal(self.db, ITEMS, "", "home food", "dinner", "2026-12-07")
        part = fd.food_part(self.db, {"kcal": 2200, "protein": 140}, "2026-12-07")
        meal = part["days"][0]["meals"][0]
        self.assertEqual(meal["id"], mid)
        self.assertEqual(meal["title"], "Roti, Dal")
        self.assertEqual((meal["kcal"], meal["fat"], meal["fiber"]), (420, 9.5, 13))
        self.assertEqual(part["days"][0]["totals"]["protein"], 19)
        self.assertEqual(part["targets"], {"kcal": 2200, "protein": 140, "carbs": None, "fat": None, "fiber": None})
        self.assertEqual(part["recent"][0]["title"], "Roti, Dal")
        # edit and delete
        fd.save_meal(self.db, ITEMS[:1], "Just roti", meal_id=mid)
        part = fd.food_part(self.db, None, "2026-12-07")
        self.assertEqual((part["days"][0]["meals"][0]["title"], part["days"][0]["totals"]["kcal"]), ("Just roti", 240))
        self.assertIsNone(fd.delete_meal(self.db, mid))
        self.assertEqual(fd.food_part(self.db, None, "2026-12-07")["days"][0]["meals"], [])

    def test_bad_meals(self):
        with self.assertRaises(ValueError):
            fd.save_meal(self.db, [{"name": " ", "kcal": 100}])
        self.assertEqual(fd.clean_items([{"name": "x", "kcal": -5, "fat": "abc"}])[0]["kcal"], 0)

    def test_slots(self):
        self.assertEqual([fd.slot_for(h) for h in (7, 13, 16, 19, 23)], ["breakfast", "lunch", "snack", "dinner", "snack"])

    def test_parse_estimate(self):
        txt = '```json\n{"title": "Dal rice", "items": [{"name": "Rice", "amount": "1 cup", "kcal": 210}], "note": ""}\n```'
        self.assertEqual(fd.parse_estimate(txt)["items"][0]["kcal"], 210)
        self.assertEqual(fd.parse_estimate({"items": ITEMS})["items"][1]["fat"], 5.5)
        with self.assertRaises(ValueError):
            fd.parse_estimate("I can't see any food here.")
        self.assertIn("Dutch", fd.estimate_prompt("dal", True, "nl"))

    def test_old_photos(self):
        fd.save_meal(self.db, ITEMS, day="2026-08-01", photo="a" * 32 + ".jpg")
        fd.save_meal(self.db, ITEMS, day="2026-12-01", photo="b" * 32 + ".jpg")
        self.assertEqual(fd.old_photos(self.db, "2026-12-07"), ["a" * 32 + ".jpg"])
        part = fd.food_part(self.db, None, "2026-12-07", days=200)
        kept = [m for d in part["days"] for m in d["meals"]]
        self.assertEqual(sorted(str(m["photo"]) for m in kept), ["None", "b" * 32 + ".jpg"])


class FoodTrackerTest(unittest.TestCase):
    def make(self, answers, services=("ai_task.generate_data",)):
        tmp = tempfile.mkdtemp()
        self.host = AIHost(answers, services=services)
        t = Tracker(self.host, os.path.join(tmp, "w.db"), CFG, tmp, "/x", {}, user_id="u1")
        run(t.start())
        return t

    def test_photo_estimate_save_comment(self):
        est = json.dumps({"title": "Roti with dal", "items": ITEMS, "note": "oil amount unclear"})
        comment = json.dumps({"normal": "Good protein.", "rocky": "Amaze, friend.", "roast": "Bold.", "butler": "Splendid, my lord."})
        t = self.make([est, comment], services=("ai_task.generate_data", "script.say"))
        name = run(t.food_photo_save(JPEG))
        self.assertTrue(os.path.isfile(t.photo_path(name)))
        with self.assertRaises(ValueError):
            run(t.food_photo_save(b"not an image"))
        run(t.food_settings(ai="ai_task.gemini", targets={"kcal": 2200}))
        out = run(t.food_estimate("2 rotis and dal", name))
        self.assertEqual((out["title"], len(out["items"]), out["note"]), ("Roti with dal", 2, "oil amount unclear"))
        call = self.host.ai_calls[0]
        self.assertEqual(call["entity_id"], "ai_task.gemini")
        self.assertEqual(call["attachments"][0]["media_content_id"],
                         f"media-source://media_source/local/workout_tracker/u1/{name}")
        self.assertIn("2 rotis and dal", call["instructions"])
        mid = run(t.food_save(out["items"], out["title"], "2 rotis and dal", photo=name, source="photo"))
        f = t.bundle["food"]["attributes"]
        self.assertEqual(f["days"][0]["totals"]["kcal"], 420)
        self.assertEqual(f["targets"]["kcal"], 2200)
        # the comment runs in the background, then goes to the phone in the house personality
        run(self.host.bg.pop())
        say = [c for c in self.host.calls if c[:2] == ("script", "say")][0][2]
        self.assertEqual((say["message"], say["to"], say["lines"]["butler"]), ("Good protein.", "phone", ["Splendid, my lord."]))
        self.assertEqual(say["title"], "Roti with dal: 420 kcal")
        self.assertIn("420 kcal of 2200", self.host.ai_calls[1]["instructions"])
        self.assertEqual(t.bundle["food"]["attributes"]["days"][0]["meals"][0]["comment"], "Good protein.")
        # deleting the meal deletes its photo
        run(t.food_delete(mid))
        self.assertFalse(os.path.exists(t.photo_path(name)))

    def test_ai_picked_automatically(self):
        t = self.make([json.dumps({"items": ITEMS[:1]})])
        self.host.entity_ids = lambda d: ["ai_task.house_voice_writer", "ai_task.google_ai_task"] if d == "ai_task" else []
        run(t.food_estimate("2 rotis"))
        self.assertEqual(self.host.ai_calls[0]["entity_id"], "ai_task.google_ai_task")
        run(t.publish(("food",)))
        f = t.bundle["food"]["attributes"]
        self.assertEqual((f["ai"], f["ai_auto"]), (None, "ai_task.google_ai_task"))

    def test_text_only_and_comments_off(self):
        t = self.make([json.dumps({"items": ITEMS[:1]})])
        run(t.food_settings(comments=False))
        out = run(t.food_estimate("2 rotis"))
        self.assertNotIn("attachments", self.host.ai_calls[0])
        self.assertNotIn("entity_id", self.host.ai_calls[0])      # Home Assistant's preferred AI Task
        run(t.food_save(out["items"]))
        self.assertEqual(self.host.bg, [])
        with self.assertRaises(ValueError):
            run(t.food_estimate("", None))
        with self.assertRaises(ValueError):
            run(t.food_save(ITEMS, day=(date.today() + timedelta(days=1)).isoformat()))


if __name__ == "__main__":
    unittest.main()
