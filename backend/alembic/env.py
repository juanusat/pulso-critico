from alembic import context
from sqlalchemy import engine_from_config, pool

from app.core.config import get_settings
from app.db import models  # noqa: F401  (registra tablas en metadata)
from app.db.base import Base

config = context.config
# asyncpg -> psycopg2 explícito (con "postgresql://" SQLAlchemy 2.0 buscaría psycopg v3).
sync_url = get_settings().database_url.replace("postgresql+asyncpg://", "postgresql+psycopg2://")
config.set_main_option("sqlalchemy.url", sync_url.replace("%", "%%"))
target_metadata = Base.metadata

def include_object(obj, name, type_, reflected, compare_to):  # type: ignore[no-untyped-def]
    # Solo gestionamos nuestras tablas; ignora spatial_ref_sys y los esquemas tiger/topology de PostGIS.
    if type_ == "table":
        return name in target_metadata.tables
    return True


def run_migrations_offline() -> None:
    context.configure(url=sync_url, target_metadata=target_metadata, literal_binds=True,
                      include_object=include_object)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}), prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata,
                          include_object=include_object, compare_type=True)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()

