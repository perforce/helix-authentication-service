#!/bin/sh
#
# Run a command, retrying with exponential backoff when it fails. Intended for
# use in the Dockerfiles to ride out transient network errors while installing
# packages (apt-get, yum, dnf) or downloading files (curl).
#
# Usage: retry <command> [args...]
#        retry sh -c 'apt-get update && apt-get -y install foo'
#
# When a step involves more than one command (e.g. update then install), wrap
# them together with `sh -c` so the whole sequence is repeated on failure; with
# apt, a failed index download in `update` often only surfaces later as a
# failed `install`.
#
# Environment:
#   RETRY_ATTEMPTS  total number of attempts (default 5)
#   RETRY_DELAY     seconds to wait before the first retry (default 5); the
#                   delay doubles after each failed attempt (5, 10, 20, 40)
#
attempts=${RETRY_ATTEMPTS:-5}
delay=${RETRY_DELAY:-5}
n=1
while :; do
    "$@" && exit 0
    status=$?
    if [ "$n" -ge "$attempts" ]; then
        echo "retry: command failed after $n attempts (exit $status): $*" >&2
        exit "$status"
    fi
    echo "retry: attempt $n of $attempts failed (exit $status), retrying in ${delay}s: $*" >&2
    sleep "$delay"
    n=$((n + 1))
    delay=$((delay * 2))
done
