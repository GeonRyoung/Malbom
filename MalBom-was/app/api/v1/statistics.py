from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Request
from pydantic import Field, field_validator
from sqlalchemy import String, case, cast, func, literal, select, union_all

from app.core.auth import transaction
from app.core.errors import ProblemError
from app.core.requests import ContractRoute, RequestModel, parse_query
from app.core.schemas import OutputModel
from app.db.attempt import PracticeAttempt
from app.db.practice import PracticeSession

router = APIRouter(route_class=ContractRoute)
SEOUL = ZoneInfo("Asia/Seoul")
DateString = Annotated[
    str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$", json_schema_extra={"format": "date"})
]


class StatisticsQuery(RequestModel):
    from_date: DateString = Field(alias="from")
    to: DateString

    @field_validator("from_date", "to")
    @classmethod
    def valid_date(cls, value):
        date.fromisoformat(value)
        return value


def statistics_query(request: Request) -> StatisticsQuery:
    return parse_query(request, StatisticsQuery)


class PracticeCounts(OutputModel):
    sessions_started: int = Field(default=0, ge=0)
    sessions_completed: int = Field(default=0, ge=0)
    attempts_recorded: int = Field(default=0, ge=0)
    distinct_contents_practiced: int = Field(default=0, ge=0)
    total_practice_duration_ms: int = Field(default=0, ge=0)


class PracticeDailyCounts(PracticeCounts):
    date: DateString


class PracticeStatistics(OutputModel):
    timezone: Literal["Asia/Seoul"] = "Asia/Seoul"
    from_date: DateString = Field(alias="from")
    to: DateString
    totals: PracticeCounts
    daily: list[PracticeDailyCounts] = Field(min_length=1, max_length=366)


def date_boundaries(query):
    first, last = date.fromisoformat(query.from_date), date.fromisoformat(query.to)
    length = (last - first).days + 1
    if not 1 <= length <= 366:
        raise ProblemError(422, "DATE_RANGE_INVALID", "조회 기간은 1일부터 366일까지입니다.")
    days = [first + timedelta(days=i) for i in range(length)]
    try:
        lower = datetime.combine(first, time.min, SEOUL).astimezone(UTC)
        uppers = [
            datetime.combine(day + timedelta(days=1), time.min, SEOUL).astimezone(UTC)
            if day < date.max
            else datetime.combine(day, time.min, SEOUL).astimezone(UTC) + timedelta(days=1)
            for day in days
        ]
    except (OverflowError, ValueError):
        raise ProblemError(
            422, "DATE_RANGE_INVALID", "지원하는 날짜 범위를 확인해 주세요."
        ) from None
    return days, lower, uppers


def statistics_statement(user_id, days, lower, uppers):
    session = PracticeSession
    attempt = PracticeAttempt

    def session_events(column, completed):
        stmt = select(
            column.label("at"),
            literal(0 if completed else 1).label("started"),
            literal(1 if completed else 0).label("completed"),
            literal(0).label("attempts"),
            literal(0).label("duration"),
            cast(literal(None), String).label("content"),
        ).where(session.user_id == user_id, column >= lower, column < uppers[-1])
        return stmt.where(session.status == "completed") if completed else stmt

    events = union_all(
        session_events(session.created_at, False),
        session_events(session.finished_at, True),
        select(
            attempt.recorded_at,
            literal(0),
            literal(0),
            literal(1),
            attempt.practice_duration_ms,
            session.content_id,
        )
        .join(session, session.id == attempt.session_id)
        .where(
            session.user_id == user_id,
            attempt.recorded_at >= lower,
            attempt.recorded_at < uppers[-1],
        ),
    ).cte("events")
    # UTC boundaries come from the same timezone database on SQLite and PostgreSQL.
    # A bounded CASE also handles historical Seoul offset/DST changes identically.
    day = case(
        *[(events.c.at < upper, day.isoformat()) for day, upper in zip(days, uppers, strict=True)]
    )
    counts = [
        func.coalesce(func.sum(events.c.started), 0).label("sessions_started"),
        func.coalesce(func.sum(events.c.completed), 0).label("sessions_completed"),
        func.coalesce(func.sum(events.c.attempts), 0).label("attempts_recorded"),
        func.count(func.distinct(events.c.content)).label("distinct_contents_practiced"),
        func.coalesce(func.sum(events.c.duration), 0).label("total_practice_duration_ms"),
    ]
    # Totals and daily use one statement snapshot; totals distinct is not a daily sum.
    return union_all(
        select(day.label("date"), *counts).group_by(day),
        select(cast(literal(None), String).label("date"), *counts),
    )


@router.get(
    "/users/me/practice-statistics",
    operation_id="getPracticeStatistics",
    response_model=PracticeStatistics,
    openapi_extra={"x-audience": "member"},
)
def get_statistics(request: Request, query: Annotated[StatisticsQuery, Depends(statistics_query)]):
    days, lower, uppers = date_boundaries(query)
    with transaction() as db:
        rows = db.execute(
            statistics_statement(request.state.auth_user_id, days, lower, uppers)
        ).mappings()
        by_day = {row["date"]: dict(row) for row in rows}
    totals = by_day.pop(None)
    totals.pop("date")
    return PracticeStatistics(
        from_date=query.from_date,
        to=query.to,
        totals=PracticeCounts(**totals),
        daily=[
            PracticeDailyCounts(**by_day.get(day.isoformat(), {"date": day.isoformat()}))
            for day in days
        ],
    )
