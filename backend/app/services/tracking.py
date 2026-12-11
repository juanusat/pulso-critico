import secrets
from datetime import datetime


def generate_tracking_code(now: datetime | None = None) -> str:
    """Código público corto, p. ej. `PC-2612-8A4F` (16 caracteres máx.)."""
    now = now or datetime.now()
    return f"PC-{now:%y%m}-{secrets.token_hex(2).upper()}"

