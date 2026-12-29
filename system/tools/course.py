#!/usr/bin/env python3
"""Edit the course as small files: unpack, check, pack. See AGENTS.md. Python 3.9+, no libraries, no network."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app"))
from onboarding.course_files import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
