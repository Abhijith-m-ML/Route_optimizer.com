"""Resize the existing Vazhikatti artwork for Android. Requires Pillow."""

from pathlib import Path

from PIL import Image, ImageDraw


frontend = Path(__file__).resolve().parents[1]
resources = frontend / "android/app/src/main/res"
logo = Image.open(frontend / "public/logo.png").convert("RGBA")
maskable = Image.open(frontend / "public/logo-maskable.png").convert("RGB")
resample = Image.Resampling.LANCZOS

for density, size in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)):
    directory = resources / f"mipmap-{density}"
    square = logo.resize((size, size), resample)
    square.save(directory / "ic_launcher.png")

    mask = Image.new("L", logo.size)
    ImageDraw.Draw(mask).ellipse((0, 0, logo.width - 1, logo.height - 1), fill=255)
    round_icon = logo.copy()
    round_icon.putalpha(mask)
    round_icon.resize((size, size), resample).save(directory / "ic_launcher_round.png")

    foreground_size = size * 108 // 48
    maskable.resize((foreground_size, foreground_size), resample).save(directory / "ic_launcher_foreground.png")

splash_directory = resources / "drawable-nodpi"
splash_directory.mkdir(exist_ok=True)
maskable.resize((288, 288), resample).save(splash_directory / "vazhikatti_splash_icon.png")
