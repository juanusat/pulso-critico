import { Building, Cable, Construction, Droplets, Route, School, type LucideIcon } from 'lucide-react'

/** Icono de cada tipo de infraestructura (mismas claves que `INFRA_LABEL`). */
export const CATEGORY_ICON: Record<string, LucideIcon> = {
  puente: Construction,
  via: Route,
  poste_electrico: Cable,
  colegio: School,
  drenaje: Droplets,
  edificacion: Building,
}

