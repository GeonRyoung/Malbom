"""Review errors shared without importing the platform-specific CSV lock."""


class ReviewError(ValueError):
    def __init__(self, message, code="invalid_review", status=400):
        super().__init__(message)
        self.code, self.status = code, status
