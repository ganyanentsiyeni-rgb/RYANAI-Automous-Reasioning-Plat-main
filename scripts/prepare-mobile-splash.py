#!/usr/bin/env python3
"""Generate the Expo-native PNG splash from RyanAI's canonical repository logo."""

from pathlib import Path

from PIL import Image, ImageChops

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
SOURCE = REPOSITORY_ROOT / "ryanai_logo.jpg"
DESTINATION = REPOSITORY_ROOT / "apps" / "mobile" / "assets" / "ryanai_logo.png"


def main() -> None:
    if not SOURCE.is_file():
        raise SystemExit(f"Canonical RyanAI logo is missing: {SOURCE}")

    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(SOURCE) as original:
        source_pixels = original.convert("RGB")
        if source_pixels.width < 1 or source_pixels.height < 1:
            raise SystemExit("Canonical RyanAI logo has invalid dimensions.")
        source_pixels.save(DESTINATION, format="PNG", optimize=True)

    with Image.open(DESTINATION) as generated:
        generated_pixels = generated.convert("RGB")
        if generated.format != "PNG" or generated.size != source_pixels.size:
            raise SystemExit("Generated native splash PNG has an invalid format or dimensions.")
        if ImageChops.difference(source_pixels, generated_pixels).getbbox() is not None:
            raise SystemExit("Generated splash artwork differs from the canonical logo pixels.")

    print(
        "Prepared native splash from canonical ryanai_logo.jpg "
        f"({source_pixels.width}x{source_pixels.height}); decoded pixels verified identical."
    )


if __name__ == "__main__":
    main()
