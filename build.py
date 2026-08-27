# -*- coding: utf-8 -*-
"""
build.py — превращает PDF-инструкцию в статический PWA-сайт в папке docs/.

Что делает:
  1. рендерит каждую страницу PDF в WebP (крупный — для чтения, мелкий — для оглавления);
  2. вытаскивает текстовый слой и складывает в search-index.json (поиск по инструкции);
  3. кладёт рядом оригинальный PDF (кнопка «скачать»);
  4. рисует иконки для домашнего экрана;
  5. прописывает список файлов и версию кэша в docs/sw.js.

Запуск:  python build.py [путь-к.pdf]
"""
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import fitz  # PyMuPDF
from PIL import Image, ImageDraw

ROOT = Path(__file__).parent
DOCS = ROOT / "docs"
SRC_PDF = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(
    r"C:/Users/Yuri/Downloads/instr_elektricheskaya_plita_gorenje_geit5c61xpg.pdf"
)

PAGE_SCALE = 2.6      # 420pt * 2.6 ≈ 1092 px по ширине — хватает для зума на Retina
THUMB_WIDTH = 220
PAGE_QUALITY = 78
THUMB_QUALITY = 60

TITLE = "Gorenje GEIT5C61XPG"
SUBTITLE = "Инструкция по эксплуатации плиты"

# Оглавление: заголовок -> номер страницы PDF (1-based). Собрано из шрифтовой
# разметки PDF (Arial-BoldMT крупным кеглем) и вычищено вручную.
TOC = [
    ("Меры безопасности", 3),
    ("Установка и подключение (предупреждения)", 5),
    ("Описание прибора", 7),
    ("Утапливаемые переключатели", 8),
    ("Индукционная варочная поверхность", 9),
    ("Посуда для индукции", 10),
    ("Степени нагрева, экономия энергии", 11),
    ("Управление варочной панелью", 11),
    ("Включение конфорок, Power Boost", 12),
    ("Блокировка от детей, таймер", 13),
    ("Выключение конфорок, остаточное тепло", 14),
    ("Ограничение мощности, объединённая зона", 15),
    ("Шум при индукции", 16),
    ("Электронный программатор", 16),
    ("Продолжительность приготовления", 17),
    ("Дополнительные функции", 18),
    ("Панель управления духовки", 19),
    ("Режимы духовки", 20),
    ("Приготовление на пару", 21),
    ("Приготовление на вертеле", 22),
    ("Очистка и обслуживание", 22),
    ("Очистка стеклокерамики", 23),
    ("Aqua Clean", 23),
    ("Направляющие, лампочка", 24),
    ("Снятие дверцы духовки", 25),
    ("Снятие стекла дверцы", 26),
    ("Таблица неисправностей", 26),
    ("Инструкция по установке", 28),
    ("Защита от опрокидывания", 29),
    ("Подключение к электросети", 30),
    ("Утилизация", 31),
    ("Контрольные блюда", 32),
]


def clean_text(raw: str) -> str:
    """Схлопывает переносы строк PDF в нормальный текст для поиска и сниппетов."""
    txt = raw.replace("\u00ad", "").replace("\xa0", " ")
    txt = re.sub(r"[ \t]+", " ", txt)
    txt = re.sub(r"\n{2,}", "\n", txt)
    lines = [ln.strip() for ln in txt.split("\n")]
    return " ".join(ln for ln in lines if ln)


def make_icon(path: Path, size: int) -> None:
    """Простая иконка: тёмный фон и четыре конфорки — узнаваемо на домашнем экране."""
    img = Image.new("RGB", (size, size), "#16181d")
    d = ImageDraw.Draw(img)
    pad = size * 0.16
    d.rounded_rectangle([pad, pad, size - pad, size - pad],
                        radius=size * 0.06, outline="#3a3f4a", width=max(2, size // 64))
    r = size * 0.115
    for cx, cy, glow in (
        (0.34, 0.34, "#ff6b35"), (0.66, 0.34, "#4a4f5c"),
        (0.34, 0.66, "#4a4f5c"), (0.66, 0.66, "#ff9f1c"),
    ):
        x, y = cx * size, cy * size
        d.ellipse([x - r, y - r, x + r, y + r], fill=glow)
    img.save(path, "PNG")


def main() -> None:
    if not SRC_PDF.exists():
        sys.exit(f"Не найден PDF: {SRC_PDF}")

    DOCS.mkdir(exist_ok=True)
    for sub in ("pages", "thumbs", "icons"):
        (DOCS / sub).mkdir(exist_ok=True)
        for old in (DOCS / sub).glob("*"):
            old.unlink()

    doc = fitz.open(SRC_PDF)
    mat = fitz.Matrix(PAGE_SCALE, PAGE_SCALE)
    pages, total_bytes = [], 0

    for i in range(doc.page_count):
        page = doc[i]
        num = i + 1
        pix = page.get_pixmap(matrix=mat, alpha=False)
        img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)

        big = DOCS / "pages" / f"p{num:02d}.webp"
        img.save(big, "WEBP", quality=PAGE_QUALITY, method=5)

        th = img.copy()
        th.thumbnail((THUMB_WIDTH, THUMB_WIDTH * 4), Image.LANCZOS)
        th.save(DOCS / "thumbs" / f"t{num:02d}.webp", "WEBP", quality=THUMB_QUALITY, method=5)

        total_bytes += big.stat().st_size
        pages.append({
            "n": num,
            "w": pix.width,
            "h": pix.height,
            "text": clean_text(page.get_text()),
        })
        print(f"  стр. {num:2d}/{doc.page_count}  {big.stat().st_size // 1024} КБ")

    shutil.copy(SRC_PDF, DOCS / "manual.pdf")

    (DOCS / "search-index.json").write_text(
        json.dumps({
            "title": TITLE,
            "subtitle": SUBTITLE,
            "pageCount": doc.page_count,
            "toc": [{"t": t, "p": p} for t, p in TOC],
            "pages": pages,
        }, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    for size, name in ((180, "icon-180.png"), (192, "icon-192.png"),
                       (512, "icon-512.png"), (1024, "icon-1024.png")):
        make_icon(DOCS / "icons" / name, size)

    bump_sw(doc.page_count)

    print(f"\nГотово: {doc.page_count} стр., страницы {total_bytes / 1048576:.1f} МБ, "
          f"всё в {DOCS}")


def bump_sw(page_count: int) -> None:
    """Подставляет в service worker актуальные списки файлов и новую версию кэша."""
    sw = DOCS / "sw.js"
    if not sw.exists():
        return
    shell = ["./", "./index.html", "./app.css", "./app.js",
             "./search-index.json", "./manifest.webmanifest",
             "./icons/icon-180.png", "./icons/icon-192.png", "./icons/icon-512.png"]
    media = [f"./pages/p{n:02d}.webp" for n in range(1, page_count + 1)]
    media += [f"./thumbs/t{n:02d}.webp" for n in range(1, page_count + 1)]

    src = sw.read_text(encoding="utf-8")
    src = re.sub(r"const SHELL = \[[^\]]*\];",
                 "const SHELL = " + json.dumps(shell, indent=2) + ";", src, flags=re.S)
    src = re.sub(r"const MEDIA = \[[^\]]*\];",
                 "const MEDIA = " + json.dumps(media, indent=2) + ";", src, flags=re.S)
    ver = int(re.search(r"const VERSION = '(?:v)?(\d+)'", src).group(1)) + 1
    src = re.sub(r"const VERSION = '(?:v)?\d+'", f"const VERSION = 'v{ver}'", src)
    sw.write_text(src, encoding="utf-8")
    print(f"  sw.js: оболочка {len(shell)} + страницы {len(media)}, версия v{ver}")


if __name__ == "__main__":
    main()
