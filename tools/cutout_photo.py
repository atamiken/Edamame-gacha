#!/usr/bin/env python3
"""
ペンギン写真切り抜きツール（透過PNG生成）

使い方:
  pip install "rembg[cpu]" pillow numpy
  python3 tools/cutout_photo.py input.jpg assets/cutouts/penguin_011.png [--model isnet-general-use]
"""

import argparse
import numpy as np
from PIL import Image, ImageOps
from rembg import new_session, remove


def main():
    parser = argparse.ArgumentParser(description="ペンギン写真から背景を除去して透過PNGを作成します")
    parser.add_argument("input", help="入力写真のパス")
    parser.add_argument("output", help="出力透過PNGのパス")
    parser.add_argument("--model", default="isnet-general-use", help="rembgモデル名 (例: isnet-general-use, u2net, birefnet-general-lite)")
    parser.add_argument("--max-size", type=int, default=1100, help="長辺の最大ピクセル数")
    args = parser.parse_args()

    im = ImageOps.exif_transpose(Image.open(args.input)).convert("RGBA")
    im.thumbnail((args.max_size, args.max_size), Image.LANCZOS)

    session = new_session(args.model)
    cut = remove(im, session=session, post_process_mask=True)

    arr = np.array(cut)
    arr[:, :, 3] = np.where(arr[:, :, 3] < 20, 0, arr[:, :, 3])
    cut = Image.fromarray(arr)

    bbox = cut.getbbox()
    if bbox:
        pad = 12
        cut = cut.crop((
            max(0, bbox[0] - pad),
            max(0, bbox[1] - pad),
            min(cut.width, bbox[2] + pad),
            min(cut.height, bbox[3] + pad),
        ))

    cut.save(args.output, optimize=True)
    print(f"Saved transparent cutout: {args.output} ({cut.size})")


if __name__ == "__main__":
    main()
