#!/usr/bin/env bash
# Smoke test the built APK on a disposable GitHub-hosted runner.
set -euo pipefail
cd "$(dirname "$0")"
trap 'echo "Failed at line $LINENO"' ERR
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
image="system-images;android-35;google_apis;x86_64"
sdkmanager "emulator" "platform-tools" "$image"
export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"
mkdir -p "$ANDROID_AVD_HOME"
avdmanager create avd --name pighub --package "$image" --device pixel_6 <<<no
if [[ ! -f "$ANDROID_AVD_HOME/pighub.ini" ]]; then
  # Some command-line tools follow XDG defaults instead of ANDROID_AVD_HOME.
  config=$(find "$HOME" "$RUNNER_TEMP" -name pighub.ini -print -quit)
  test -n "$config"
  export ANDROID_AVD_HOME="${config%/*}"
fi
emulator -list-avds | grep -Fx pighub
if [[ ! -w /dev/kvm ]]; then
  sudo chgrp "$(id -gn)" /dev/kvm
  sudo chmod g+rw /dev/kvm
fi
emulator -avd pighub -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect >"$RUNNER_TEMP/emulator.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
timeout 100 adb wait-for-device || { tail -50 "$RUNNER_TEMP/emulator.log"; exit 1; }
timeout 240 adb shell 'until [ "$(getprop sys.boot_completed)" = 1 ]; do logcat -d -t 1 >/dev/null; done'
for setting in window_animation_scale transition_animation_scale animator_duration_scale; do
  adb shell settings put global "$setting" 0
done
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
adb install build/PigHub-test.apk
adb shell am start -W -n io.pighub.console/.Console
# Check the actual form, then load a closed local port to exercise WebView failure and Back.
screen() {
  adb shell uiautomator dump /sdcard/window.xml >/dev/null
  adb exec-out cat /sdcard/window.xml >"$RUNNER_TEMP/pighub.xml"
  grep -oE 'text="[^"]+"' "$RUNNER_TEMP/pighub.xml" || true
}
tap() {
  local bounds
  bounds=$(grep -oE "$1[^>]*bounds=\"[^\"]+\"" "$RUNNER_TEMP/pighub.xml" | sed -E 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]"/\1 \2 \3 \4/')
  read -r x y right bottom <<<"$bounds"
  adb shell input tap "$(( (x + right) / 2 ))" "$(( (y + bottom) / 2 ))"
}
screen
grep -q 'PigHub  /  连接电脑' "$RUNNER_TEMP/pighub.xml"
grep -q '扫描配对二维码' "$RUNNER_TEMP/pighub.xml"
# Permission denial must not strand the user: the scanner has a manual-input fallback.
tap 'text="扫描配对二维码"'
screen
adb shell input keyevent KEYCODE_BACK
screen
# A dismissed permission dialog still leaves the scanner's explicit manual fallback.
if grep -q '取消，手动输入' "$RUNNER_TEMP/pighub.xml"; then
  tap 'text="取消，手动输入"'
  screen
fi
grep -q '扫描配对二维码' "$RUNNER_TEMP/pighub.xml"
tap 'class="android.widget.EditText"'
adb shell input text 'https://127.0.0.1:18799'
if adb shell dumpsys input_method | grep 'mInputShown=true' >/dev/null; then
  adb shell input keyevent KEYCODE_BACK
fi
screen
tap 'text="连接"'
for attempt in {1..10}; do
  screen
  if grep -q '无法加载' "$RUNNER_TEMP/pighub.xml"; then break; fi
done
grep -q '无法加载' "$RUNNER_TEMP/pighub.xml"
adb shell input keyevent KEYCODE_BACK
screen
grep -q 'class="android.widget.EditText"' "$RUNNER_TEMP/pighub.xml"
grep -q 'https://127.0.0.1:18799' "$RUNNER_TEMP/pighub.xml"
echo "Android 35: installed, launched, handled connection failure and returned to saved origin."
