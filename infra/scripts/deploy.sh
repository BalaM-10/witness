#!/usr/bin/env bash
# Deploys Witness to the development environment and upgrades the install.
# Run from the project root in Git Bash:  bash infra/scripts/deploy.sh
set -euo pipefail

npm install
npm test
forge deploy --non-interactive -e development
forge install --upgrade --non-interactive -e development --product jira || echo "Not installed yet. Run: forge install"
