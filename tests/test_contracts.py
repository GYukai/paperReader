import json
import unittest
from datetime import datetime

from app.jobs import job_to_dict
from app.models import BackgroundJob, Collection, Paper, Tag
from app.serializers import paper_to_dict


class ContractTests(unittest.TestCase):
    def test_paper_to_dict_preserves_response_shape(self):
        paper = Paper(
            id=42,
            arxiv_id="2401.00042",
            title="Serialized paper",
            authors=["Ada", "Grace"],
            abstract="A compact abstract",
            published_date="2024-01-03",
            url="https://arxiv.org/abs/2401.00042",
            pdf_url="https://arxiv.org/pdf/2401.00042.pdf",
            citation_count=5,
            read=True,
            notes="## Notes",
            note_doc=json.dumps({"version": 1, "blocks": [{"id": "b1", "type": "heading", "text": "Notes"}]}),
            added_date=datetime(2024, 1, 4, 12, 0, 0),
        )
        paper.tags = [Tag(id=7, name="Model", color="#336699")]
        paper.collections = [Collection(id=8, name="Inbox", color="#663399")]

        data = paper_to_dict(paper)

        self.assertEqual(data["id"], 42)
        self.assertEqual(data["authors"], ["Ada", "Grace"])
        self.assertEqual(data["tags"], [{"id": 7, "name": "Model", "color": "#336699"}])
        self.assertEqual(data["collections"], [{"id": 8, "name": "Inbox", "color": "#663399"}])
        self.assertEqual(data["note_doc"]["blocks"][0]["id"], "b1")
        self.assertIn("related_groups", data)
        self.assertIn("note_annotations", data)

    def test_job_to_dict_parses_json_fields_and_dates(self):
        now = datetime(2024, 1, 5, 9, 30, 0)
        job = BackgroundJob(
            id=3,
            job_type="citation_refresh",
            status="completed",
            label="Refresh citations",
            payload='{"paper_id":42}',
            result='{"changed":true}',
            attempt_history='[{"status":"completed"}]',
            paper_id=42,
            attempt_count=1,
            max_attempts=5,
            available_at=now,
            started_at=now,
            completed_at=now,
            created_at=now,
            updated_at=now,
        )

        data = job_to_dict(job)

        self.assertEqual(data["payload"], {"paper_id": 42})
        self.assertEqual(data["result"], {"changed": True})
        self.assertEqual(data["attempt_history"], [{"status": "completed"}])
        self.assertEqual(data["available_at"], "2024-01-05T09:30:00")
        self.assertEqual(data["error"], "")


if __name__ == "__main__":
    unittest.main()
