from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..bibtex_export import biblatex_filename, format_bibtex_export
from ..database import get_db
from ..models import Collection, Paper
from ..schemas import BibTeXExportRequest

router = APIRouter()


@router.post("/api/exports/biblatex")
def export_biblatex(req: BibTeXExportRequest, db: Session = Depends(get_db)):
    paper_ids = [paper_id for paper_id in req.paper_ids if paper_id is not None]
    filename = "papers-selection.bib"

    if paper_ids:
        paper_rows = db.query(Paper).filter(Paper.id.in_(paper_ids)).all()
        paper_by_id = {paper.id: paper for paper in paper_rows}
        papers = [paper_by_id[paper_id] for paper_id in paper_ids if paper_id in paper_by_id]
        if not papers:
            raise HTTPException(status_code=404, detail="No papers found to export")
    elif req.collection_id is not None:
        collection = db.query(Collection).filter(Collection.id == req.collection_id).first()
        if not collection:
            raise HTTPException(status_code=404, detail="Collection not found")
        papers = (
            db.query(Paper)
            .filter(Paper.collections.any(Collection.id == collection.id))
            .order_by(Paper.added_date.desc())
            .all()
        )
        filename = biblatex_filename(collection.name)
    else:
        raise HTTPException(status_code=400, detail="Select papers or a collection to export")

    return {
        "filename": filename,
        "mime_type": "application/x-bibtex;charset=utf-8",
        "content": format_bibtex_export(papers),
        "count": len(papers),
    }
