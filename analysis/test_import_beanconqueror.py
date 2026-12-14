"""Run: python3 -I -m unittest discover -s analysis -p 'test_*.py'"""

import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from import_beanconqueror import plan_write  # noqa: E402

BODY = {
    "annotations": {"actualDoseWeight": 22.0, "drinkTds": 1.5, "extras": {"beanconqueror": {"brewId": "b"}}},
    "workflow": {"context": {"coffeeName": "Bean", "grinderSetting": "2.5"}},
}


def current(recorded_by_skin, beanconqueror=None, tds=None, coffee=None, dose=None):
    return {
        "annotations": {"actualDoseWeight": dose, "drinkTds": tds},
        "beanconqueror": beanconqueror,
        "context": {"coffeeName": coffee, "grinderSetting": None},
        "recorded_by_skin": recorded_by_skin,
    }


class PlanWriteTest(unittest.TestCase):
    def test_skips_a_brew_that_was_already_imported(self):
        self.assertIsNone(plan_write(BODY, current(False, beanconqueror={"brewId": "a"})))

    def test_overwrites_an_older_brew(self):
        self.assertEqual(plan_write(BODY, current(False, dose=18.0)), BODY)

    def test_only_fills_empty_fields_on_a_skin_brew(self):
        body = plan_write(BODY, current(True, tds=1.42, coffee="Skin bean", dose=22.5))
        self.assertEqual(body["annotations"], {"extras": {"beanconqueror": {"brewId": "b"}}})
        self.assertEqual(body["workflow"]["context"], {"grinderSetting": "2.5"})


if __name__ == "__main__":
    unittest.main()
