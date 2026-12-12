import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { format } from "date-fns";
import { ChevronDown, Search } from "lucide-react";
import { SearchSuggestionInput } from "@/components/SearchSuggestionInput";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LogLevel } from "@/lib/api";

const searchSchema = z.object({
  service: z.string().optional(),
  trace_id: z.string().optional(),
  level: z.enum(["", "DEBUG", "INFO", "WARN", "ERROR", "FATAL"]).optional(),
  q: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

export type SearchFormValues = z.infer<typeof searchSchema>;

type SuggestionField = "service" | "trace_id" | "q";
type SearchSuggestions = Record<SuggestionField, readonly string[]>;

const timePresets = [
  { label: "15 phút qua", minutes: 15 },
  { label: "1 giờ qua", minutes: 60 },
  { label: "24 giờ qua", minutes: 1440 },
];

export function SearchForm({
  defaultValues,
  onSubmit,
  suggestions,
}: {
  defaultValues?: Partial<SearchFormValues>;
  onSubmit: (values: SearchFormValues) => void;
  suggestions: SearchSuggestions;
}) {
  const form = useForm<SearchFormValues>({
    resolver: zodResolver(searchSchema),
    defaultValues: { service: "", trace_id: "", level: "", q: "", from: "", to: "", ...defaultValues },
  });

  function suggestionField(name: SuggestionField, label: string, placeholder: string, className?: string) {
    return (
      <div className="space-y-1.5">
        <Label id={`${name}-label`} htmlFor={name}>{label}</Label>
        <Controller
          control={form.control}
          name={name}
          render={({ field }) => (
            <SearchSuggestionInput
              {...field}
              id={name}
              value={field.value ?? ""}
              placeholder={placeholder}
              className={className}
              suggestions={suggestions[name]}
            />
          )}
        />
      </div>
    );
  }

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7 xl:items-end"
    >
      {suggestionField("service", "Service", "Chọn hoặc nhập service")}
      {suggestionField("trace_id", "Trace ID", "Chọn hoặc nhập Trace ID", "font-mono")}
      <div className="space-y-1.5">
        <Label htmlFor="level">Level</Label>
        <select
          id="level"
          aria-label="Level"
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          {...form.register("level")}
        >
          <option value="">Tất cả level</option>
          {(["DEBUG", "INFO", "WARN", "ERROR", "FATAL"] satisfies LogLevel[]).map((level) => (
            <option value={level} key={level}>{level}</option>
          ))}
        </select>
      </div>
      {suggestionField("q", "Từ khoá", "Chọn hoặc nhập từ khoá")}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-1">
          <Label htmlFor="from">Từ thời điểm</Label>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="xs" aria-label="Chọn nhanh thời gian">
                Chọn nhanh <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {timePresets.map(({ label, minutes }) => (
                <DropdownMenuItem key={minutes} onSelect={() => {
                  const from = format(new Date(Date.now() - minutes * 60_000), "yyyy-MM-dd'T'HH:mm");
                  form.setValue("from", from, { shouldDirty: true });
                }}>
                  {label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onSelect={() => form.setValue("from", "", { shouldDirty: true })}>
                Xóa mốc thời gian
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <Input id="from" type="datetime-local" step="0.001" {...form.register("from")} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="to">Đến thời điểm</Label>
        <Input id="to" type="datetime-local" step="0.001" {...form.register("to")} />
      </div>
      <Button type="submit" className="gap-2">
        <Search className="h-4 w-4" />
        Tìm kiếm
      </Button>
    </form>
  );
}
