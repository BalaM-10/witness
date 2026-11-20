#!/usr/bin/env bash
# Follows the app's logs while you test on your site.
set -euo pipefail
forge logs --tail -e development
