import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Display label for a stored subtopic name. Internal values stay as
 *  stored (topic filters match them exactly); only the rendered label
 *  fixes acronym casing: "Ac Circuits" -> "AC Circuits", "Rc" -> "RC",
 *  and possessives the extractor flattened ("Kirchhoffs"). */
export function displayTopicLabel(name: string): string {
  return name
    .replace(/\bAc\b/g, 'AC')
    .replace(/\bRc\b/g, 'RC')
    .replace(/\bDc\b/g, 'DC')
    .replace(/\bKirchhoffs\b/g, "Kirchhoff's")
    .replace(/\bAmperes\b/g, "Ampere's")
}
