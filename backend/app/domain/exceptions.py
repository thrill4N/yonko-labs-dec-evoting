from __future__ import annotations


class DomainError(Exception):
    """Base exception for expected domain failures mapped to safe HTTP errors."""

    status_code: int = 400
    error_code: str = "DOMAIN_ERROR"
    safe_message: str = "The request could not be completed."

    def __init__(self, message: str | None = None) -> None:
        super().__init__(message or self.safe_message)
        self.message = message or self.safe_message


class ValidationDomainError(DomainError):
    status_code = 422
    error_code = "INVALID_INPUT"
    safe_message = "One or more input fields are invalid."


class AuthenticationError(DomainError):
    status_code = 401
    error_code = "UNAUTHORIZED"
    safe_message = "Authentication is required."


class CsrfValidationError(DomainError):
    status_code = 403
    error_code = "CSRF_INVALID"
    safe_message = "Security token missing or invalid. Please sign in again."


class TerminalUnauthorizedError(AuthenticationError):
    error_code = "INVALID_TERMINAL"
    safe_message = "The terminal session is invalid or expired."


class InvalidPinError(AuthenticationError):
    error_code = "INVALID_OFFICIAL_PIN"
    safe_message = "The PIN was not accepted."


class AccountLockedError(DomainError):
    status_code = 423
    error_code = "ACCOUNT_LOCKED"
    safe_message = "This account is locked after 5 failed sign-ins."


class InvalidBallotTokenError(DomainError):
    status_code = 401
    error_code = "INVALID_BALLOT_TOKEN"
    safe_message = "Ballot authorization token is invalid."


class BallotProvinceMismatchError(DomainError):
    status_code = 403
    error_code = "BALLOT_PROVINCE_MISMATCH"
    safe_message = "This ballot authorization is not valid for the current terminal."


class ExpiredBallotTokenError(DomainError):
    status_code = 410
    error_code = "BALLOT_TOKEN_EXPIRED"
    safe_message = "Ballot authorization token has expired."


class RateLimitExceededError(DomainError):
    status_code = 429
    error_code = "RATE_LIMITED"
    safe_message = "Too many requests. Please wait a moment and try again."


class DatabaseUnavailableError(DomainError):
    status_code = 503
    error_code = "TEMPORARY_UNAVAILABLE"
    safe_message = "A required service is temporarily unavailable."


class ImportConflictError(DomainError):
    status_code = 409
    error_code = "IMPORT_CONFLICT"
    safe_message = "Import detected a conflicting existing record."


class IntegrityError(DomainError):
    status_code = 500
    error_code = "INTEGRITY_FAILURE"
    safe_message = "An integrity check failed."


class ResultsNotPublishedError(DomainError):
    status_code = 403
    error_code = "RESULTS_NOT_PUBLISHED"
    safe_message = "Final results are not available until voting has closed."


class InvalidElectionTransitionError(DomainError):
    status_code = 409
    error_code = "INVALID_ELECTION_TRANSITION"
    safe_message = "This election status change is not allowed."
