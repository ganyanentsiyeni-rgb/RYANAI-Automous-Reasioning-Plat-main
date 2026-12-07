#!/usr/bin/env python3
"""Offline security tests for the RyanAI CLI HTTP client."""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ryan_cli


class RyanCliRequestTests(unittest.TestCase):
    def test_post_disables_redirects(self) -> None:
        response = Mock()
        response.json.return_value = {"success": True, "output": "RyanAI response"}

        with patch.dict(os.environ, {"API_BASE_URL": "https://api.example.invalid"}), patch.object(
            ryan_cli.requests, "post", return_value=response
        ) as post:
            self.assertEqual(ryan_cli.ask("hello"), "RyanAI response")

        self.assertEqual(post.call_args.kwargs["allow_redirects"], False)
        self.assertEqual(post.call_args.kwargs["json"], {"prompt": "hello"})

    def test_non_http_scheme_is_rejected_before_network_request(self) -> None:
        with patch.dict(os.environ, {"API_BASE_URL": "file:///etc/passwd"}), patch.object(
            ryan_cli.requests, "post"
        ) as post:
            with self.assertRaisesRegex(ValueError, "must use http"):
                ryan_cli.ask("hello")
        post.assert_not_called()


if __name__ == "__main__":
    unittest.main()
