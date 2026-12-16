"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Card, cn } from "@/components/ui/primitives";
import { UiText, useLanguage } from "@/context/LanguageContext";
import { LoadingState } from "@/components/shared/LoadingState";
import { getAdminUserDisplayName } from "@/lib/admin-users/admin-users-format";
import type {
  AdminUser,
  AdminUserFilters,
  AdminUsersSearchParams,
} from "@/lib/admin-users/admin-users-types";
import { AdminUsersFilters } from "./AdminUsersFilters";
import { AdminUsersHeader } from "./AdminUsersHeader";
import { AdminUsersTable } from "./AdminUsersTable";

// ini jumlah maksimal pagination, jd klo udah lebih dr 5 bakal ke page selanjutnya
const PAGE_SIZE = 5;

//ini pilihan sortingnyaa
const SORT_OPTIONS = [
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "name-asc", label: "Name (A-Z)" },
  { value: "name-desc", label: "Name (Z-A)" },
];

type AdminUsersPageContentProps = {
  searchParams?: AdminUsersSearchParams & { sort?: string; page?: string };
};

export function AdminUsersPageContent({
  searchParams,
}: AdminUsersPageContentProps) {
  const { t: translateUi } = useLanguage();
  const router = useRouter();
  const { sort: sortParam, page: pageParam, ...apiParams } = searchParams ?? {};
  // sort & page are handled in the browser, so they are not sent to the API
  const query = new URLSearchParams(Object.entries(apiParams)).toString();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((current) => current + 1), []);
  const [data, setData] = useState<{
    filters: AdminUserFilters;
    users: AdminUser[];
  }>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/users?${query}`, {
      headers: {
        Authorization: `Bearer ${localStorage.getItem("livon-token") ?? ""}`,
      },
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error("Failed to load users");
        return response.json();
      })
      .then((result) => {
        setData(result);
        setFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [query, revision]);

  function updateQuery(changes: Record<string, string>) {
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) params.set(key, value);
    router.push(`/admin/users?${params.toString()}`, { scroll: false });
  }

  if (failed)
    return (
      <p className="p-6">
        <UiText>Failed to load users</UiText>
      </p>
    );
  if (!data) return <LoadingState />;
  const { filters, users } = data;

  const sort = SORT_OPTIONS.some((option) => option.value === sortParam)
    ? (sortParam as string)
    : "newest";
  const sortedUsers = sortUsers(users, sort);

  //ini kode buat paginationyaa
  const totalPages = Math.max(1, Math.ceil(sortedUsers.length / PAGE_SIZE)); // ini bikin minimal halaman 1
  const requestedPage = Number(pageParam);
  const page =
    Number.isInteger(requestedPage) && requestedPage >= 1
      ? Math.min(requestedPage, totalPages)
      : 1; // ini validasi mastiin minimal 1 halaman kalo misal kurang dari 1 dan bukan bilangan bulat itu gabisa
  const firstIndex = (page - 1) * PAGE_SIZE;
  const pageUsers = sortedUsers.slice(firstIndex, firstIndex + PAGE_SIZE);
  const pageNumbers = Array.from({ length: totalPages }, (_, i) => i + 1);

  return (
    <div className="min-h-full space-y-6 bg-slate-50 p-4 dark:bg-[#0B1120] sm:p-6 md:p-8">
      <AdminUsersHeader usersCount={users.length} />

      <Card className="border-green-100 p-4 shadow-sm dark:border-gray-800 sm:p-5">
        <AdminUsersFilters filters={filters} />
        {/* Keeps the chosen sort when the search/filter form is submitted */}
        <input
          type="hidden"
          name="sort"
          value={sort}
          form="user-filters-form"
        />

        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
          <label
            htmlFor="users-sort"
            className="text-xs font-semibold text-gray-500 dark:text-gray-300"
          >
            {translateUi("Sort by")}
          </label>
          <div className="relative w-full sm:w-48">
            <select
              id="users-sort"
              value={sort}
              onChange={(event) =>
                updateQuery({ sort: event.target.value, page: "1" })
              }
              className="h-11 w-full cursor-pointer appearance-none rounded-xl border border-green-200 bg-white pl-9 pr-8 text-xs font-bold text-gray-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-green-500/50 dark:border-gray-800 dark:bg-[#1F2937] dark:text-white"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {translateUi(option.label)}
                </option>
              ))}
            </select>
            <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-green-600" />
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          </div>
        </div>

        <AdminUsersTable users={pageUsers} onChange={refresh} />

        <nav
          aria-label="Pagination"
          className="mt-5 flex flex-col items-center gap-3 border-t border-gray-100 pt-4 dark:border-gray-800 sm:flex-row sm:justify-between"
        >
          <p className="text-xs text-gray-500 dark:text-gray-300">
            {sortedUsers.length === 0
              ? translateUi("No users found")
              : `${firstIndex + 1}-${firstIndex + pageUsers.length} / ${sortedUsers.length}`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <button
              type="button"
              disabled={page === 1}
              onClick={() => updateQuery({ page: String(page - 1) })}
              className={pageButtonClass}
            >
              <ChevronLeft className="h-4 w-4" />
              <span>{translateUi("Previous")}</span>
            </button>
            {pageNumbers.map((number) => (
              <button
                key={number}
                type="button"
                aria-current={number === page ? "page" : undefined}
                onClick={() => updateQuery({ page: String(number) })}
                className={cn(
                  pageButtonClass,
                  "min-w-9 justify-center",
                  number === page &&
                    "border-green-600 bg-green-600 text-white hover:bg-green-600 dark:border-green-600 dark:bg-green-600",
                )}
              >
                {number}
              </button>
            ))}
            <button
              type="button"
              disabled={page === totalPages}
              onClick={() => updateQuery({ page: String(page + 1) })}
              className={pageButtonClass}
            >
              <span>{translateUi("Next")}</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </nav>
      </Card>
    </div>
  );
}

//ini bikin styling buat tombol paginationnya, biar klo diakhir nonaktif
const pageButtonClass =
  "inline-flex h-9 items-center gap-1 rounded-lg border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-700 hover:bg-green-50 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white dark:border-gray-700 dark:bg-[#1F2937] dark:text-white";

// ini fungsi buat ngurutinnya, ada array user trs klo pilih oldest bakal dibalik, dan urutan nama abjad itu bisa acd bisa desc
function sortUsers(users: AdminUser[], sort: string) {
  if (sort === "oldest") return [...users].reverse();
  if (sort === "name-asc" || sort === "name-desc") {
    const sorted = [...users].sort((a, b) =>
      getAdminUserDisplayName(a).localeCompare(
        getAdminUserDisplayName(b),
        "id",
        {
          sensitivity: "base",
        },
      ),
    );
    return sort === "name-desc" ? sorted.reverse() : sorted;
  }
  return users;
}
