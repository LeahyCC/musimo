"""The music bot's modules import one way: the chat on top, the engine under it and the song
picking at the bottom. The chat and the engine used to import each other inside functions."""

import ast
import unittest
from pathlib import Path

LIBRARY = Path(__file__).resolve().parents[1] / "backend" / "library"
PACKAGE = "backend.library."
# Top to bottom. A module may import only from the rows below its own.
LAYERS: tuple[tuple[str, ...], ...] = (
    ("music_bot",),  # the chat
    ("proposals",),
    ("engine",),
    ("bot_select",),  # the song picking
    ("bot_text",),
    ("bot_plan", "bot_ollama", "bot_prompts", "interpreter"),
    ("engine_contract", "bot_error"),
)
LEVEL = {name: level for level, names in enumerate(LAYERS) for name in names}


def bot_imports(name: str) -> list[tuple[str, bool]]:
    """The music bot modules `name` imports, and whether each import is at the top of the file."""
    tree = ast.parse((LIBRARY / f"{name}.py").read_text(encoding="utf-8"))
    top = {id(node) for node in tree.body}
    found: list[tuple[str, bool]] = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.ImportFrom) or not (node.module or "").startswith(PACKAGE):
            continue
        imported = (node.module or "").removeprefix(PACKAGE)
        if imported in LEVEL:
            found.append((imported, id(node) in top))
    return found


class LayerTests(unittest.TestCase):
    def test_every_module_imports_only_what_is_below_it(self) -> None:
        upward = [
            f"{name} imports {imported}"
            for name, level in LEVEL.items()
            for imported, _ in bot_imports(name)
            if LEVEL[imported] <= level
        ]
        self.assertEqual(upward, [])

    def test_nothing_below_the_chat_imports_it(self) -> None:
        for name in LEVEL:
            if name != "music_bot":
                self.assertNotIn("music_bot", [found for found, _ in bot_imports(name)], name)

    def test_these_modules_import_each_other_at_the_top_of_the_file(self) -> None:
        # An import inside a function is how the old loop was hidden.
        inside = [
            f"{name} imports {imported} inside a function"
            for name in LEVEL
            for imported, at_top in bot_imports(name)
            if not at_top
        ]
        self.assertEqual(inside, [])


if __name__ == "__main__":
    unittest.main()
