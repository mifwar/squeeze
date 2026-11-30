#!/bin/sh
# Extracts the frames shown in the promo so rendering is frame-accurate.
cd "$(dirname "$0")/../assets" || exit 1
rm -rf frames && mkdir -p frames/o frames/c frames/h
ffmpeg -v error -ss 0.5 -i mifwar-tour.mov -t 6 -vf fps=60 -q:v 2 frames/h/%04d.jpg
for p in o:mifwar-tour.mov c:compressed.mp4; do
  ffmpeg -v error -ss 14 -i "${p#*:}" -t 6.6 -vf fps=60 -q:v 2 "frames/${p%%:*}/%04d.jpg"
done
