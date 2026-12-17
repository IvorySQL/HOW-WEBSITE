"use client"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export function DirectoryFilter({ label, value, onChange, options }: {
  label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[]
}) {
  return <Select value={value} onValueChange={value => { if (value !== null) onChange(value) }}>
    <SelectTrigger aria-label={label} className="min-w-40"><SelectValue>{options.find(option => option.value === value)?.label}</SelectValue></SelectTrigger>
    <SelectContent>{options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
  </Select>
}
