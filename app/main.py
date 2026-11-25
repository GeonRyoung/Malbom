import os

from fastapi import FastAPI

from app.api.v1.account_deletion import router as account_deletion_router
from app.api.v1.admin_contents import router as admin_contents_router
from app.api.v1.analysis import router as analysis_router
from app.api.v1.attempts import router as attempts_router
from app.api.v1.auth import router as auth_router
from app.api.v1.coach import router as coach_router
from app.api.v1.contents import router as contents_router
from app.api.v1.devices import router as devices_router
from app.api.v1.feedback import router as feedback_router
from app.api.v1.health import router as health_router
from app.api.v1.institution_reports import router as reports_router
from app.api.v1.institutions import router as institutions_router
from app.api.v1.learning import router as learning_router
from app.api.v1.password_change import router as password_change_router
from app.api.v1.password_reset import router as password_reset_router
from app.api.v1.policy_consents import router as policy_consents_router
from app.api.v1.practice import router as practice_router
from app.api.v1.profile import router as profile_router
from app.api.v1.registration import router as registration_router
from app.api.v1.rewards import router as rewards_router
from app.api.v1.statistics import router as statistics_router
from app.core.errors import register_error_handlers
from app.core.middleware import ResponseContractMiddleware
from app.core.request_size import RequestSizeMiddleware


def create_app() -> FastAPI:
    # API 계약의 원본은 contracts/openapi.yaml이므로 자동 생성 문서는 노출하지 않는다.
    app = FastAPI(title="MalBom WAS", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(RequestSizeMiddleware)
    # 마지막 등록이 바깥쪽이다. 413 응답에도 요청 ID와 공통 헤더를 붙인다.
    app.add_middleware(ResponseContractMiddleware)
    register_error_handlers(app)
    app.include_router(health_router, prefix="/api/v1")
    app.include_router(contents_router, prefix="/api/v1")
    app.include_router(auth_router, prefix="/api/v1")
    app.include_router(registration_router, prefix="/api/v1")
    app.include_router(practice_router, prefix="/api/v1")
    app.include_router(analysis_router, prefix="/api/v1")
    app.include_router(attempts_router, prefix="/api/v1")
    app.include_router(password_reset_router, prefix="/api/v1")
    app.include_router(password_change_router, prefix="/api/v1")
    app.include_router(account_deletion_router, prefix="/api/v1")
    app.include_router(admin_contents_router, prefix="/api/v1")
    app.include_router(policy_consents_router, prefix="/api/v1")
    app.include_router(profile_router, prefix="/api/v1")
    app.include_router(statistics_router, prefix="/api/v1")
    app.include_router(institutions_router, prefix="/api/v1")
    app.include_router(devices_router, prefix="/api/v1")
    app.include_router(learning_router, prefix="/api/v1")
    app.include_router(coach_router, prefix="/api/v1")
    app.include_router(feedback_router, prefix="/api/v1")
    app.include_router(rewards_router, prefix="/api/v1")
    app.include_router(reports_router, prefix="/api/v1")
    if os.environ.get("MALBOM_PUBLIC_REFERENCE_PILOT") == "1":
        from app.api.v1.public_reference import router as public_reference_router
        from app.coach.public_reference import CloudReferenceSearch, PublicReferenceSearch

        origin = os.environ.get("ANALYSIS_RAG_ORIGIN")
        app.state.public_reference_search = (
            CloudReferenceSearch(origin) if origin else PublicReferenceSearch()
        )
        app.include_router(public_reference_router, prefix="/api/v1")
    return app


app = create_app()
