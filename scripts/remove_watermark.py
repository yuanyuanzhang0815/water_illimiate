#!/usr/bin/env python3
"""Remove marked regions from an image with OpenCV inpainting.

Only use this on images that you own or have permission to edit.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import cv2
import numpy as np


def parse_rect(value: str) -> tuple[int, int, int, int]:
    try:
        x, y, width, height = (int(part.strip()) for part in value.split(","))
    except (ValueError, TypeError) as exc:
        raise argparse.ArgumentTypeError("rect must be x,y,width,height") from exc
    if width <= 0 or height <= 0:
        raise argparse.ArgumentTypeError("width and height must be positive")
    return x, y, width, height


def main() -> None:
    parser = argparse.ArgumentParser(description="Remove authorized image marks using inpainting")
    parser.add_argument("input", type=Path, help="input image path")
    parser.add_argument("output", type=Path, help="output image path")
    parser.add_argument("--rect", action="append", type=parse_rect, default=[], help="region x,y,width,height; repeatable")
    parser.add_argument(
        "--rect-mode",
        choices=("smart", "solid"),
        default="smart",
        help="smart detects light lettering inside each rectangle; solid repairs the full rectangle",
    )
    parser.add_argument("--mask", type=Path, help="optional black/white mask; white pixels are repaired")
    parser.add_argument("--padding", type=int, default=4, help="expand each rectangle by this many pixels")
    parser.add_argument("--radius", type=float, default=5.0, help="inpainting radius")
    parser.add_argument("--method", choices=("telea", "ns"), default="telea")
    args = parser.parse_args()

    image = cv2.imread(str(args.input), cv2.IMREAD_COLOR)
    if image is None:
        parser.error(f"cannot read input image: {args.input}")

    height, width = image.shape[:2]
    mask = np.zeros((height, width), dtype=np.uint8)

    if args.mask:
        external = cv2.imread(str(args.mask), cv2.IMREAD_GRAYSCALE)
        if external is None:
            parser.error(f"cannot read mask image: {args.mask}")
        if external.shape != mask.shape:
            external = cv2.resize(external, (width, height), interpolation=cv2.INTER_NEAREST)
        mask = cv2.threshold(external, 127, 255, cv2.THRESH_BINARY)[1]

    for x, y, rect_width, rect_height in args.rect:
        p = max(0, args.padding)
        x0, y0 = max(0, x - p), max(0, y - p)
        x1, y1 = min(width, x + rect_width + p), min(height, y + rect_height + p)
        if args.rect_mode == "solid":
            cv2.rectangle(mask, (x0, y0), (x1, y1), 255, thickness=-1)
        else:
            roi = image[y0:y1, x0:x1]
            gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
            hsv = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
            blur = cv2.GaussianBlur(gray, (0, 0), sigmaX=5.0)
            bright_detail = cv2.subtract(gray, blur)
            value_floor = max(95, int(np.percentile(gray, 48)))
            candidate = np.where(
                (bright_detail > 3) & (gray > value_floor) & (hsv[:, :, 1] < 145),
                255,
                0,
            ).astype(np.uint8)
            candidate = cv2.morphologyEx(candidate, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
            candidate = cv2.dilate(candidate, np.ones((3, 3), np.uint8), iterations=2)
            mask[y0:y1, x0:x1] = cv2.bitwise_or(mask[y0:y1, x0:x1], candidate)

    if not np.any(mask):
        parser.error("provide at least one --rect or --mask")

    method = cv2.INPAINT_TELEA if args.method == "telea" else cv2.INPAINT_NS
    repaired = cv2.inpaint(image, mask, max(1.0, args.radius), method)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if not cv2.imwrite(str(args.output), repaired):
        raise SystemExit(f"failed to write output: {args.output}")
    print(f"saved: {args.output}")


if __name__ == "__main__":
    main()
