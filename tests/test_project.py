import sys
import unittest
from pathlib import Path

import demiurge


class ProjectTests(unittest.TestCase):
    def test_standard_library_entry_directory(self):
        self.assertGreaterEqual(sys.version_info, (3, 11))
        self.assertTrue(Path(demiurge.__file__).is_file())
