from sqlalchemy import Select, func, select, true
from sqlalchemy.engine import RowMapping
from sqlalchemy.orm import Session


def page_rows(
    db: Session,
    statement: Select,
    *,
    order: tuple[tuple[str, bool], ...],
    page: int,
    page_size: int,
) -> tuple[list[RowMapping], int]:
    """Count and page share one SQL snapshot, including pages past the last item.

    Order entries are trusted model column names and a descending flag. The final
    order column must be unique (id) to keep pagination deterministic.
    """
    filtered = statement.cte("filtered_records")
    totals = select(func.count().label("total_items")).select_from(filtered).cte("totals")

    def ordering(table):
        return [
            table.c[name].desc() if descending else table.c[name].asc()
            for name, descending in order
        ]

    items = (
        select(filtered)
        .order_by(*ordering(filtered))
        .offset((page - 1) * page_size)
        .limit(page_size)
        .cte("page_items")
    )
    rows = (
        db.execute(
            select(totals.c.total_items, *items.c)
            .select_from(totals.outerjoin(items, true()))
            .order_by(*ordering(items))
        )
        .mappings()
        .all()
    )
    return [row for row in rows if row["id"] is not None], rows[0]["total_items"]
