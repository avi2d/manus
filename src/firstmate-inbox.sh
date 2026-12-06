#!/usr/bin/env bash
set -e

library=$1
task=$2
state="$FM_HOME/state"
meta="$state/$task.meta"
inbox="$state/$task.inbox"

[ -f "$meta" ] && [ ! -L "$state" ] || exit 1
. "$library"

message=$(cat)
lock=$(fm_meta_lock_path "$meta")
fm_task_inbox_lock_acquire "$lock"
trap 'fm_lock_release "$lock"' EXIT
[ -f "$meta" ] && [ ! -L "$meta" ] && [ ! -L "$inbox" ] && [ ! -L "$inbox/handled" ] || exit 1
[ -z "$(fm_meta_get "$meta" remote_host)" ] || exit 1
backend=$(fm_backend_of_meta "$meta")
target=$(fm_backend_target_of_meta "$meta")
fm_backend_is_known "$backend"
record=$(fm_task_inbox_write_idempotent "$state" "$task" "$message")
fm_lock_release "$lock"
trap - EXIT
case "$record" in */handled/*) exit 0 ;; esac

fm_task_inbox_ring "$backend" "$target" "$record" "fm-$task" || true
