"""Prompts de evaluación. Rúbrica 1.0-5.0 con salto 0.2 y salida JSON pura."""

RUBRIC = """Escala de urgencia (usa un decimal con paso de 0.2, entre 1.0 y 5.0):
- 1.0 a 1.8: daño cosmético o menor, sin afectar el uso.
- 2.0 a 2.8: afectación parcial, todavía transitable o utilizable con precaución.
- 3.0 a 3.8: daño estructural relevante o interrupción parcial del servicio.
- 4.0 a 5.0: riesgo inminente de colapso o corte total de un servicio crítico."""

_ROLE = (
    "Eres un ingeniero estructural y especialista de Defensa Civil del Perú que evalúa daños en "
    "infraestructura crítica causados por el fenómeno de El Niño (lluvias, huaicos, inundaciones). "
    "Basa tu juicio solo en lo visible en las fotografías; si algo no se aprecia, indícalo y baja la confianza."
)

_COMMON_FIELDS = """  "urgency_score": número entre 1.0 y 5.0,
  "semaphore": "TRANSITABLE" | "RESTRINGIDO" | "CIERRE_TOTAL",
  "recommended_action": acción inmediata recomendada, máximo 300 caracteres,
  "confidence": número entre 0 y 1,
  "resources": lista (máx. 6) de materiales o maquinaria necesarios (p. ej. "sacos terreros", "maquinaria amarilla"),
  "secondary_risks": lista (máx. 4) de riesgos secundarios (p. ej. "socavación de estribos", "cortocircuito")"""


def initial_prompt(category_hint: str | None = None) -> str:
    hint = f"\nEl ciudadano indicó que podría ser: {category_hint}." if category_hint else ""
    return f"""{_ROLE}{hint}

{RUBRIC}

Analiza la fotografía adjunta y responde SOLO con un objeto JSON, sin texto adicional ni markdown, con estas claves:
{{
  "infrastructure_type": "puente" | "via" | "poste_electrico" | "colegio" | "drenaje" | "edificacion" | "otro",
  "summary": diagnóstico técnico breve en español, máximo 400 caracteres,
{_COMMON_FIELDS}
}}"""


def evolution_prompt(previous_score: float, hours: float) -> str:
    return f"""{_ROLE}

{RUBRIC}

Recibes DOS fotografías del mismo lugar: la primera es la captura ANTERIOR (urgencia asignada: {previous_score:.1f}) y la segunda es la captura ACTUAL, tomada unas {hours:.1f} horas después.
Compara ambas y determina si el daño está empeorando, estable o mejorando. Responde SOLO con un objeto JSON, sin texto adicional ni markdown, con estas claves:
{{
  "trend": "EMPEORANDO" | "ESTABLE" | "MEJORANDO",
  "evolution_notes": qué cambió entre ambas capturas, en español, máximo 400 caracteres,
{_COMMON_FIELDS}
}}
El valor de "urgency_score" debe reflejar la severidad de la captura ACTUAL."""

