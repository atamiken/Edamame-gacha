#!/usr/bin/env python3
"""
ペンギンガチャ（仮） カード画像一括生成ツール

使い方:
  1. assets/cutouts/ に切り抜き透過PNG（例: penguin_011.png）を配置
  2. data/cards_manifest.json にカード情報を追記
  3. python3 tools/build_cards.py を実行
     -> assets/cards/card_XXX.png と data/cards.js を自動生成します。
"""

import json
import os
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = ROOT / "data" / "cards_manifest.json"
CARDS_JS_PATH = ROOT / "data" / "cards.js"
PARTS_DIR = ROOT / "assets" / "parts"
CARDS_OUT_DIR = ROOT / "assets" / "cards"

CARD_W, CARD_H = 720, 960

FONT_CANDIDATES_BOLD = [
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
    "/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc",
    "C:/Windows/Fonts/meiryob.ttc",
]
FONT_CANDIDATES_REG = [
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/ヒラギノ角ゴシック W3.ttc",
    "C:/Windows/Fonts/meiryo.ttc",
]


def load_font(candidates, size, index=2):
    """Load a Japanese-capable font (index=2 is JP in NotoSansCJK .ttc)."""
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size, index=index)
            except Exception:
                try:
                    return ImageFont.truetype(path, size, index=0)
                except Exception:
                    pass
    return ImageFont.load_default()


def cover_resize(im: Image.Image, target_w: int, target_h: int) -> Image.Image:
    src_w, src_h = im.size
    scale = max(target_w / src_w, target_h / src_h)
    nw, nh = int(round(src_w * scale)), int(round(src_h * scale))
    resized = im.resize((nw, nh), Image.LANCZOS)
    left = (nw - target_w) // 2
    top = (nh - target_h) // 2
    return resized.crop((left, top, left + target_w, top + target_h))


def draw_text_with_outline(draw, xy, text, font, fill, stroke_fill=(8, 16, 30, 230), stroke_width=4, anchor="mm"):
    draw.text(
        xy,
        text,
        font=font,
        fill=fill,
        anchor=anchor,
        stroke_width=stroke_width,
        stroke_fill=stroke_fill,
    )


def make_penguin_shadow_and_glow(cutout: Image.Image, rarity: str):
    alpha = cutout.split()[3]

    # Soft drop shadow
    shadow = Image.new("RGBA", cutout.size, (4, 12, 26, 0))
    shadow.putalpha(alpha.point(lambda a: int(a * 0.52)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=14))

    # Subtle rarity rim glow
    glow_colors = {
        "R": (175, 242, 255, 0),
        "SR": (255, 206, 112, 0),
        "SSR": (255, 238, 175, 0),
        "SECRET": (255, 224, 245, 0),
    }
    glow_strength = {"R": 0.30, "SR": 0.62, "SSR": 0.82, "SECRET": 0.85}.get(rarity, 0.3)
    glow_radius = {"R": 12, "SR": 22, "SSR": 30, "SECRET": 30}.get(rarity, 12)
    glow = Image.new("RGBA", cutout.size, glow_colors.get(rarity, (175, 242, 255, 0)))
    glow.putalpha(alpha.point(lambda a: int(a * glow_strength)))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=glow_radius))

    return shadow, glow


def build_single_card(card: dict, font_name, font_sub, font_id, font_tag):
    rarity = card["rarity"].upper()
    rkey = rarity.lower()
    visual_key = "ssr" if rarity == "SECRET" else rkey
    card_id = card["id"]
    display_id = card.get("display_id", f"No.{card_id}")

    # 1. Background (Humboldt rocky cactus beach: R=day, SR=sunrise, SSR/SECRET=rainbow)
    bg_path = PARTS_DIR / f"bg_{visual_key}.jpg"
    canvas = cover_resize(Image.open(bg_path).convert("RGBA"), CARD_W, CARD_H)

    # 2. Penguin cutout
    cutout_path = ROOT / card["cutout"]
    cutout = Image.open(cutout_path).convert("RGBA")

    framing = card.get("framing", "full")  # "full" or "bust"
    scale_mult = float(card.get("scale", 1.0))
    offset_x = int(card.get("offset_x", 0))
    offset_y = int(card.get("offset_y", 0))

    if framing == "bust":
        max_w = int(630 * scale_mult)
        max_h = int(680 * scale_mult)
    else:
        max_w = int(590 * scale_mult)
        max_h = int(640 * scale_mult)

    ratio = min(max_w / cutout.width, max_h / cutout.height)
    nw = max(1, int(round(cutout.width * ratio)))
    nh = max(1, int(round(cutout.height * ratio)))
    cutout = cutout.resize((nw, nh), Image.LANCZOS)

    px = (CARD_W - nw) // 2 + offset_x
    if framing == "bust":
        py = 835 - nh + offset_y
    else:
        py = 748 - nh + offset_y

    # Glow + Shadow + Cutout
    shadow, glow = make_penguin_shadow_and_glow(cutout, rarity)
    canvas.alpha_composite(glow, (px, py))
    canvas.alpha_composite(shadow, (px + 8, py + 12))
    canvas.alpha_composite(cutout, (px, py))

    # 3. Frame overlay
    frame_path = PARTS_DIR / f"frame_{visual_key}.png"
    frame = Image.open(frame_path).convert("RGBA").resize((CARD_W, CARD_H), Image.LANCZOS)
    canvas.alpha_composite(frame, (0, 0))

    # 4. Rarity badge (top-left)
    badge_path = PARTS_DIR / f"badge_{rkey}.png"
    badge = Image.open(badge_path).convert("RGBA")
    target_bh = 142 if rarity == "SECRET" else 148 if rarity == "SSR" else 138 if rarity == "SR" else 132
    bw = int(round(badge.width * (target_bh / badge.height)))
    badge = badge.resize((bw, target_bh), Image.LANCZOS)
    canvas.alpha_composite(badge, (24, 26))

    # 5. ID Pill (top-right)
    overlay = Image.new("RGBA", (CARD_W, CARD_H), (0, 0, 0, 0))
    odraw = ImageDraw.Draw(overlay)

    pill_border = {
        "R": (132, 232, 245, 235),
        "SR": (255, 212, 102, 245),
        "SSR": (255, 232, 155, 255),
        "SECRET": (255, 196, 242, 255),
    }.get(rarity, (132, 232, 245, 235))
    pill_bg = {
        "R": (8, 30, 44, 215),
        "SR": (36, 16, 6, 225),
        "SSR": (16, 14, 44, 232),
        "SECRET": (28, 12, 54, 238),
    }.get(rarity, (8, 30, 44, 215))

    pill_rect = [488, 40, 676, 94] if rarity == "SECRET" else [500, 40, 676, 94]
    pill_cx = (pill_rect[0] + pill_rect[2]) // 2
    odraw.rounded_rectangle(pill_rect, radius=27, fill=pill_bg, outline=pill_border, width=3)
    draw_text_with_outline(
        odraw,
        (pill_cx, 67),
        display_id,
        font_id,
        fill=(255, 244, 196, 255) if rarity == "SECRET" else (255, 255, 255, 255),
        stroke_fill=(6, 12, 24, 220),
        stroke_width=3,
        anchor="mm",
    )

    # 6. Bottom Nameplate text
    name_color = {
        "R": (245, 253, 255, 255),
        "SR": (255, 240, 178, 255),
        "SSR": (255, 248, 200, 255),
        "SECRET": (255, 244, 210, 255),
    }.get(rarity, (245, 253, 255, 255))
    sub_color = {
        "R": (168, 238, 248, 248),
        "SR": (255, 210, 142, 250),
        "SSR": (255, 206, 242, 255),
        "SECRET": (180, 248, 236, 255),
    }.get(rarity, (168, 238, 248, 248))

    # Small situation pill / tag
    tag_text = f"◆ {card.get('tag', 'えだまめちゃんコレクション')} ◆"
    draw_text_with_outline(
        odraw,
        (CARD_W // 2, 792),
        tag_text,
        font_tag,
        fill=sub_color,
        stroke_fill=(8, 14, 28, 230),
        stroke_width=3,
        anchor="mm",
    )

    # Main title (auto-shrink if long)
    title = card["name"]
    title_font = font_name
    if len(title) >= 11:
        title_font = load_font(FONT_CANDIDATES_BOLD, 40)
    elif len(title) >= 9:
        title_font = load_font(FONT_CANDIDATES_BOLD, 44)

    draw_text_with_outline(
        odraw,
        (CARD_W // 2, 845),
        title,
        title_font,
        fill=name_color,
        stroke_fill=(6, 12, 28, 245),
        stroke_width=6,
        anchor="mm",
    )

    # Subtitle
    draw_text_with_outline(
        odraw,
        (CARD_W // 2, 898),
        card.get("subtitle", ""),
        font_sub,
        fill=(228, 238, 250, 240),
        stroke_fill=(6, 12, 28, 235),
        stroke_width=4,
        anchor="mm",
    )

    canvas.alpha_composite(overlay, (0, 0))

    # Clip card to rounded corners so PNG looks sleek everywhere
    mask = Image.new("L", (CARD_W, CARD_H), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle([4, 4, CARD_W - 5, CARD_H - 5], radius=38, fill=255)
    out = Image.new("RGBA", (CARD_W, CARD_H), (0, 0, 0, 0))
    out.paste(canvas, (0, 0), mask)

    out_path = CARDS_OUT_DIR / f"card_{card_id}.png"
    out.save(out_path, optimize=True)
    return f"assets/cards/card_{card_id}.png"


def main():
    CARDS_OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))

    font_name = load_font(FONT_CANDIDATES_BOLD, 48)
    font_sub = load_font(FONT_CANDIDATES_REG, 24)
    font_id = load_font(FONT_CANDIDATES_BOLD, 30)
    font_tag = load_font(FONT_CANDIDATES_BOLD, 20)

    js_cards = []
    for card in manifest:
        card_img_rel = build_single_card(card, font_name, font_sub, font_id, font_tag)
        display_id = card.get("display_id", f"No.{card['id']}")
        print(f"Built {display_id} ({card['id']}) [{card['rarity']}] {card['name']} -> {card_img_rel}")
        js_cards.append({
            "id": card["id"],
            "displayId": display_id,
            "rarity": card["rarity"].upper(),
            "name": card["name"],
            "subtitle": card.get("subtitle", ""),
            "tag": card.get("tag", "えだまめちゃん"),
            "flavor": card.get("flavor", ""),
            "image": card_img_rel,
            "cutout": card["cutout"],
            "sourceFile": card.get("source_file", ""),
        })

    js_content = (
        "// Auto-generated by tools/build_cards.py from data/cards_manifest.json\n"
        "// 新しいカードを追加する場合は data/cards_manifest.json を編集して build_cards.py を実行するか、\n"
        "// この配列に直接エントリを追加してください。\n"
        f"window.PENGUIN_CARDS = {json.dumps(js_cards, ensure_ascii=False, indent=2)};\n"
    )
    CARDS_JS_PATH.write_text(js_content, encoding="utf-8")
    print(f"Wrote {CARDS_JS_PATH} ({len(js_cards)} cards)")


if __name__ == "__main__":
    main()
