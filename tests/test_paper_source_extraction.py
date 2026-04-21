import unittest

from app.arxiv_client import extract_arxiv_id, extract_doi


class PaperSourceExtractionTests(unittest.TestCase):
    def test_extract_arxiv_id_from_pdf_fragment(self):
        self.assertEqual(
            extract_arxiv_id("https://arxiv.org/pdf/2511.02097v2#page=4.86"),
            "2511.02097",
        )

    def test_extract_arxiv_id_from_varied_arxiv_urls(self):
        cases = {
            "2301.00001v3": "2301.00001",
            "https://arxiv.org/abs/2301.00001?context=cs": "2301.00001",
            "https://arxiv.org/pdf/2301.00001v2.pdf?download=1": "2301.00001",
            "https://arxiv.org/ftp/arxiv/papers/2511/2511.02097.pdf#page=2": "2511.02097",
            "https://ar5iv.org/html/math.GT/0309136v1": "math.GT/0309136",
        }
        for value, expected in cases.items():
            with self.subTest(value=value):
                self.assertEqual(extract_arxiv_id(value), expected)

    def test_extract_doi_from_raw_and_urls(self):
        cases = {
            "10.1145/3343031.3351034": "10.1145/3343031.3351034",
            "doi:10.1145/3343031.3351034": "10.1145/3343031.3351034",
            "https://doi.org/10.1145/3343031.3351034": "10.1145/3343031.3351034",
            "https://dl.acm.org/doi/10.1145/3343031.3351034?download=true": "10.1145/3343031.3351034",
        }
        for value, expected in cases.items():
            with self.subTest(value=value):
                self.assertEqual(extract_doi(value), expected)


if __name__ == "__main__":
    unittest.main()
