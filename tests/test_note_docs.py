import unittest

from app.note_docs import markdown_to_note_doc, note_doc_block_ids, note_doc_to_markdown, normalize_note_doc


class NoteDocTests(unittest.TestCase):
    def test_markdown_round_trips_basic_blocks(self):
        doc = markdown_to_note_doc("## Heading\n\n- first\n  - second\n\n$$\nx+y\n$$")

        self.assertEqual(doc["version"], 1)
        self.assertEqual([block["type"] for block in doc["blocks"]], ["heading", "list", "list", "equation"])
        self.assertEqual(doc["blocks"][2]["indent"], 1)
        self.assertIn("## Heading", note_doc_to_markdown(doc))

    def test_normalize_note_doc_dedupes_block_ids(self):
        doc = normalize_note_doc({
            "blocks": [
                {"id": "same", "type": "paragraph", "text": "A"},
                {"id": "same", "type": "unknown", "text": "B"},
            ]
        })

        ids = [block["id"] for block in doc["blocks"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(doc["blocks"][1]["type"], "paragraph")
        self.assertEqual(note_doc_block_ids(doc), set(ids))


if __name__ == "__main__":
    unittest.main()
