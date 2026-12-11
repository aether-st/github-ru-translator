#!/usr/bin/env python3
"""
tools/make-icons.py
---------------------------------------------------------------------------
Генератор иконок расширения без внешних зависимостей (только stdlib).

Рисует скруглённый квадрат с градиентом и белые буквы «RU»
(шрифт 5x7, нарисованный прямо в коде), затем уменьшает картинку
с суперсэмплингом 4x — так края получаются гладкими.

Запуск:  python3 tools/make-icons.py
Результат: icons/icon16.png, icon32.png, icon48.png, icon128.png
"""

import os
import struct
import zlib

# --- 5x7 точечные буквы ------------------------------------------------------
GLYPHS = {
    "R": [
        "11110",
        "10001",
        "10001",
        "11110",
        "10100",
        "10010",
        "10001",
    ],
    "U": [
        "10001",
        "10001",
        "10001",
        "10001",
        "10001",
        "10001",
        "01110",
    ],
}

COLOR_FROM = (31, 111, 235)    # #1f6feb
COLOR_TO = (130, 80, 223)      # #8250df
SS = 4                          # коэффициент суперсэмплинга


def write_png(path, width, height, pixels):
    """pixels: список строк, каждая строка — bytes RGBA длиной width*4."""
    raw = b"".join(b"\x00" + row for row in pixels)

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )
    with open(path, "wb") as handle:
        handle.write(png)


def build_big(size, text="RU"):
    """Рисует большую (size*SS) картинку: скруглённый квадрат + буквы."""
    big = size * SS
    radius = max(SS, int(big * 0.22))

    # Геометрия текста.
    letters = [GLYPHS[ch] for ch in text if ch in GLYPHS]
    cell_w = 5
    cell_h = 7
    gap = 1
    total_cells = len(letters) * cell_w + (len(letters) - 1) * gap
    scale = max(1, int(round(big * 0.60 / total_cells)))
    text_w = total_cells * scale
    text_h = cell_h * scale
    text_x0 = (big - text_w) // 2
    text_y0 = (big - text_h) // 2

    # Карта «белая ли буква» — считаем один раз.
    mask = [[False] * big for _ in range(big)]
    cursor_x = text_x0
    for glyph in letters:
        for row in range(cell_h):
            for col in range(cell_w):
                if glyph[row][col] == "1":
                    for dy in range(scale):
                        for dx in range(scale):
                            x = cursor_x + col * scale + dx
                            y = text_y0 + row * scale + dy
                            if 0 <= x < big and 0 <= y < big:
                                mask[y][x] = True
        cursor_x += (cell_w + gap) * scale

    rows = []
    for y in range(big):
        row = bytearray()
        for x in range(big):
            if not inside_rounded_rect(x, y, big, radius):
                row += bytes((0, 0, 0, 0))
                continue
            if mask[y][x]:
                row += bytes((255, 255, 255, 255))
                continue
            t = (x + y) / (2.0 * max(1, big - 1))
            r = int(COLOR_FROM[0] + (COLOR_TO[0] - COLOR_FROM[0]) * t)
            g = int(COLOR_FROM[1] + (COLOR_TO[1] - COLOR_FROM[1]) * t)
            b = int(COLOR_FROM[2] + (COLOR_TO[2] - COLOR_FROM[2]) * t)
            row += bytes((r, g, b, 255))
        rows.append(bytes(row))
    return rows


def inside_rounded_rect(x, y, size, radius):
    """Точка внутри квадрата со скруглёнными углами."""
    cx = min(max(x, radius), size - 1 - radius)
    cy = min(max(y, radius), size - 1 - radius)
    dx = x - cx
    dy = y - cy
    return dx * dx + dy * dy <= radius * radius


def downsample(rows, size):
    """Усредняет блоки SS x SS — получается сглаженная картинка size x size."""
    big = size * SS
    out = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            r = g = b = a = 0
            for dy in range(SS):
                src = rows[y * SS + dy]
                base = (x * SS) * 4
                for dx in range(SS):
                    offset = base + dx * 4
                    r += src[offset]
                    g += src[offset + 1]
                    b += src[offset + 2]
                    a += src[offset + 3]
            n = SS * SS
            row += bytes((r // n, g // n, b // n, a // n))
        out.append(bytes(row))
    assert len(out[0]) == size * 4
    return out


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    icons_dir = os.path.join(root, "icons")
    os.makedirs(icons_dir, exist_ok=True)

    for size in (16, 32, 48, 128):
        big_rows = build_big(size)
        small_rows = downsample(big_rows, size)
        path = os.path.join(icons_dir, "icon%d.png" % size)
        write_png(path, size, size, small_rows)
        print("создано: %s (%dx%d)" % (path, size, size))


if __name__ == "__main__":
    main()
