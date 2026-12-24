#!/bin/zsh
set -e
S=$1
A=io.github.1518213712-eng.shoal
D=dist/ios/look/arrive
xcrun simctl ui $S appearance dark
xcrun simctl launch --terminate-running-process $S $A -demo arrival -water abyss -AppleLanguages '(zh-Hans)' -AppleLocale zh_CN
xcrun simctl io $S recordVideo --codec=h264 --force $D/arrival.mp4 &
rec=$!
sleep 7
kill -INT $rec
wait $rec || true
xcrun simctl terminate $S $A
