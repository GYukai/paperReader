import os
import tempfile
import unittest

db_file = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
db_file.close()
os.environ["PAPER_READER_DATABASE_URL"] = f"sqlite:///{db_file.name}"

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Collection, Paper, Tag  # noqa: E402


class BatchApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        db = SessionLocal()
        try:
            cls.tag = Tag(name="Batch", color="#336699")
            cls.collection = Collection(name="Batch Collection", color="#663399")
            cls.paper_a = Paper(
                arxiv_id="2401.00001",
                title="Batch paper A",
                authors=["A"],
                abstract="A test abstract",
                published_date="2024-01-01",
                url="https://arxiv.org/abs/2401.00001",
                pdf_url="https://arxiv.org/pdf/2401.00001.pdf",
            )
            cls.paper_b = Paper(
                arxiv_id="2401.00002",
                title="Batch paper B",
                authors=["B"],
                abstract="Another test abstract",
                published_date="2024-01-02",
                url="https://arxiv.org/abs/2401.00002",
                pdf_url="https://arxiv.org/pdf/2401.00002.pdf",
            )
            db.add_all([cls.tag, cls.collection, cls.paper_a, cls.paper_b])
            db.commit()
            for item in (cls.tag, cls.collection, cls.paper_a, cls.paper_b):
                db.refresh(item)
            cls.tag_id = cls.tag.id
            cls.collection_id = cls.collection.id
            cls.paper_ids = [cls.paper_a.id, cls.paper_b.id]
        finally:
            db.close()

    @classmethod
    def tearDownClass(cls):
        try:
            os.unlink(db_file.name)
        except FileNotFoundError:
            pass

    def test_batch_set_read_and_add_tags(self):
        read_response = self.client.patch("/api/papers/batch", json={
            "paper_ids": self.paper_ids,
            "action": "set_read",
            "read": True,
        })
        self.assertEqual(read_response.status_code, 200)
        self.assertTrue(all(paper["read"] for paper in read_response.json()["papers"]))

        tag_response = self.client.patch("/api/papers/batch", json={
            "paper_ids": self.paper_ids,
            "action": "add_tags",
            "tag_ids": [self.tag_id],
        })
        self.assertEqual(tag_response.status_code, 200)
        for paper in tag_response.json()["papers"]:
            self.assertEqual([tag["id"] for tag in paper["tags"]], [self.tag_id])

    def test_batch_move_to_collection(self):
        response = self.client.patch("/api/papers/batch", json={
            "paper_ids": self.paper_ids,
            "action": "move_to_collection",
            "collection_id": self.collection_id,
        })
        self.assertEqual(response.status_code, 200)
        for paper in response.json()["papers"]:
            self.assertEqual([collection["id"] for collection in paper["collections"]], [self.collection_id])

    def test_list_papers_filters_and_serializes(self):
        response = self.client.get("/api/papers", params={"q": "Batch paper A"})
        self.assertEqual(response.status_code, 200)

        body = response.json()
        self.assertEqual(body["total"], 1)
        self.assertEqual(body["papers"][0]["title"], "Batch paper A")
        self.assertIn("note_doc", body["papers"][0])
        self.assertIn("related_groups", body["papers"][0])

    def test_z_batch_delete_returns_deleted_ids(self):
        response = self.client.patch("/api/papers/batch", json={
            "paper_ids": self.paper_ids,
            "action": "delete",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(sorted(response.json()["deleted_ids"]), sorted(self.paper_ids))

        list_response = self.client.get("/api/papers")
        self.assertEqual(list_response.status_code, 200)
        remaining_ids = [paper["id"] for paper in list_response.json()["papers"]]
        self.assertTrue(all(paper_id not in remaining_ids for paper_id in self.paper_ids))


if __name__ == "__main__":
    unittest.main()
