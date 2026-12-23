#!/bin/sh
# Waits for the database, migrates and serves, in one process. See the module.
exec python -m app.scripts.serve
