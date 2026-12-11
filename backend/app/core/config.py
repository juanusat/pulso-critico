from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../.env"), extra="ignore")

    postgres_user: str = "pulsocritico"
    postgres_password: str = ""
    postgres_db: str = "pulsocritico"
    postgres_host: str = "postgis"
    postgres_port: int = 5432

    redis_url: str = "redis://redis:6379/0"

    minio_endpoint: str = "minio:9000"
    minio_root_user: str = "minioadmin"
    minio_root_password: str = ""
    minio_bucket: str = "pulsocritico-media"

    jwt_secret: str = ""
    jwt_access_minutes: int = 30
    jwt_refresh_days: int = 7

    admin_email: str = "admin@pulsocritico.pe"
    admin_password: str = ""

    ai_provider_mode: str = "mock"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    # auto: claves "AQ." -> Vertex AI Express, el resto -> AI Studio. También se puede forzar.
    gemini_endpoint: str = "auto"
    openrouter_api_key: str = ""
    openrouter_model: str = "google/gemini-2.5-flash-lite"
    ai_free_rpm: int = 10
    ai_max_paid_calls_per_day: int = 100

    rate_limit_per_minute: int = 30
    max_upload_bytes: int = 3 * 1024 * 1024

    @property
    def database_url(self) -> str:
        return (
            f"postgresql+asyncpg://{self.postgres_user}:{self.postgres_password}"
            f"@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()

