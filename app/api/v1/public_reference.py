"""Opt-in, signed-in public-source search. Never consumes a private coach scope."""

from fastapi import APIRouter, Depends, Request
from fastapi.exceptions import RequestValidationError
from pydantic import Field

from app.core.errors import ProblemError
from app.core.requests import ContractRoute, RequestModel, no_query


class ReferenceRoute(ContractRoute):
    def get_route_handler(self):
        checked = super().get_route_handler()

        async def handler(request):
            try:
                return await checked(request)
            except RequestValidationError:
                # Even unexpected input field names are not reflected.
                raise ProblemError(422, "VALIDATION_ERROR", "입력값을 확인해 주세요.") from None

        return handler


router = APIRouter(route_class=ReferenceRoute, dependencies=[Depends(no_query)])


class PublicReferenceInput(RequestModel):
    question: str = Field(min_length=1, max_length=300)


@router.post(
    "/coach/public-reference/search",
    operation_id="searchPublicReference",
    openapi_extra={"x-audience": "member"},
)
def search_public_reference(request: Request, body: PublicReferenceInput):
    return request.app.state.public_reference_search.lookup(body.question)
