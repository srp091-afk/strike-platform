"use client";

import { Check, Copy, Link2, Loader2, Plus, Trash2, UserPlus, Users, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { crmFetch } from "@/components/crm/crm-api";
import type {
  CrmRoundRobinMember,
  CrmTeamInvite,
  CrmTeamMember,
  CrmTeamSettings,
} from "@/lib/crm/phase3-types";
import {
  canInviteRole,
  canModifyTeamMember,
  crmScopeLabel,
  teamRoleLabel,
  type CrmScope,
  type InviteRole,
  type TeamRole,
} from "@/lib/team-permissions";

type TeamTabProps = {
  teamMembers: CrmTeamMember[];
  teamSettings: CrmTeamSettings;
  actorRole: TeamRole;
  isPlatformAdmin?: boolean;
  canManageTeam: boolean;
  onTeamSettingsChanged: (settings: CrmTeamSettings) => void;
  onMembersChanged?: (members: CrmTeamMember[]) => void;
};

export function TeamTab({
  teamMembers,
  teamSettings,
  actorRole,
  isPlatformAdmin = false,
  canManageTeam,
  onTeamSettingsChanged,
  onMembersChanged,
}: TeamTabProps) {
  const canInviteRop = canInviteRole(actorRole, "rop", isPlatformAdmin);
  const [members, setMembers] = useState<CrmTeamMember[]>(teamMembers);
  const [invites, setInvites] = useState<CrmTeamInvite[]>([]);
  const [loadingInvites, setLoadingInvites] = useState(canManageTeam);

  const [rrEnabled, setRrEnabled] = useState(teamSettings.roundRobinEnabled);
  const [rrMembers, setRrMembers] = useState<CrmRoundRobinMember[]>(() =>
    teamMembers.map((m) => {
      const existing = teamSettings.roundRobinMembers.find((r) => r.userId === m.userId);
      return {
        userId: m.userId,
        name: m.name,
        email: m.email,
        active: existing ? existing.active : true,
      };
    }),
  );

  // Invite form state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<InviteRole>("manager");
  const [crmScope, setCrmScope] = useState<CrmScope>("own_and_unassigned");
  const [canExportCsv, setCanExportCsv] = useState(false);
  const [addToRoundRobin, setAddToRoundRobin] = useState(true);
  const [sipExtension, setSipExtension] = useState("");
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [createdUrl, setCreatedUrl] = useState("");
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [savingTeam, setSavingTeam] = useState(false);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const onTeamSettingsChangedRef = useRef(onTeamSettingsChanged);
  const onMembersChangedRef = useRef(onMembersChanged);

  useEffect(() => {
    onTeamSettingsChangedRef.current = onTeamSettingsChanged;
    onMembersChangedRef.current = onMembersChanged;
  }, [onTeamSettingsChanged, onMembersChanged]);

  useEffect(() => {
    if (!canManageTeam) return;
    let cancelled = false;
    crmFetch<{
      members: CrmTeamMember[];
      invites: CrmTeamInvite[];
      settings: CrmTeamSettings;
    }>("/api/crm/team/invites")
      .then((res) => {
        if (cancelled) return;
        setInvites(res.invites);
        setMembers(res.members);
        onMembersChangedRef.current?.(res.members);
        setRrMembers(
          res.members.map((m) => {
            const existing = res.settings.roundRobinMembers.find((r) => r.userId === m.userId);
            return {
              userId: m.userId,
              name: m.name,
              email: m.email,
              active: existing ? existing.active : true,
            };
          }),
        );
        setRrEnabled(res.settings.roundRobinEnabled);
        onTeamSettingsChangedRef.current(res.settings);
      })
      .catch(() => {
        // keep existing state if invites endpoint hasn't been migrated yet
      })
      .finally(() => {
        if (!cancelled) setLoadingInvites(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canManageTeam]);

  async function handleSaveRoundRobin() {
    if (!canManageTeam || savingTeam) return;
    setError("");
    setNotice("");
    setSavingTeam(true);
    try {
      const res = await crmFetch<{ settings: CrmTeamSettings }>("/api/crm/team", {
        method: "PATCH",
        body: JSON.stringify({
          roundRobinEnabled: rrEnabled,
          roundRobinMembers: rrMembers,
        }),
      });
      onTeamSettingsChanged(res.settings);
      setNotice("Настройки очереди Round-Robin сохранены.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить настройки команды.");
    } finally {
      setSavingTeam(false);
    }
  }

  async function handleCreateInvite(event: React.FormEvent) {
    event.preventDefault();
    if (!canManageTeam || creatingInvite) return;
    setError("");
    setNotice("");
    setCreatingInvite(true);
    try {
      const effectiveRole: InviteRole = canInviteRop ? role : "manager";
      const res = await crmFetch<{ invite: CrmTeamInvite; inviteUrl: string }>(
        "/api/crm/team/invites",
        {
          method: "POST",
          body: JSON.stringify({
            email: email.trim(),
            displayName: displayName.trim() || null,
            role: effectiveRole,
            crmScope: effectiveRole === "rop" ? "all" : crmScope,
            canExportCsv: effectiveRole === "rop" ? true : canExportCsv,
            addToRoundRobin,
            sipExtension: sipExtension.trim() || null,
          }),
        },
      );
      setCreatedUrl(res.inviteUrl);
      setCopiedUrl(false);
      setInvites((prev) => [res.invite, ...prev.filter((i) => i.email !== res.invite.email)]);
      setEmail("");
      setDisplayName("");
      setSipExtension("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать ссылку-приглашение.");
    } finally {
      setCreatingInvite(false);
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    if (!canManageTeam || busyInviteId) return;
    setError("");
    setBusyInviteId(inviteId);
    try {
      await crmFetch(`/api/crm/team/invites/${inviteId}`, { method: "DELETE" });
      setInvites((prev) => prev.filter((i) => i.id !== inviteId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отозвать приглашение.");
    } finally {
      setBusyInviteId(null);
    }
  }

  async function handlePatchMember(
    memberUserId: string,
    patch: { crmScope?: CrmScope; canExportCsv?: boolean; teamRole?: TeamRole },
  ) {
    if (!canManageTeam || busyMemberId) return;
    setError("");
    setBusyMemberId(memberUserId);
    try {
      await crmFetch(`/api/crm/team/members/${memberUserId}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      const nextMembers = members.map((m) =>
        m.userId === memberUserId
          ? {
              ...m,
              ...(patch.teamRole ? { teamRole: patch.teamRole } : {}),
              ...(patch.crmScope ? { crmScope: patch.crmScope } : {}),
              ...(typeof patch.canExportCsv === "boolean"
                ? { canExportCsv: patch.canExportCsv }
                : {}),
            }
          : m,
      );
      setMembers(nextMembers);
      onMembersChanged?.(nextMembers);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось обновить права сотрудника.");
    } finally {
      setBusyMemberId(null);
    }
  }

  async function handleRemoveMember(memberUserId: string) {
    if (!canManageTeam || busyMemberId) return;
    setError("");
    setBusyMemberId(memberUserId);
    try {
      await crmFetch(`/api/crm/team/members/${memberUserId}`, { method: "DELETE" });
      const nextMembers = members.filter((m) => m.userId !== memberUserId);
      const nextRr = rrMembers.filter((r) => r.userId !== memberUserId);
      setMembers(nextMembers);
      setRrMembers(nextRr);
      onMembersChanged?.(nextMembers);
      onTeamSettingsChanged({ ...teamSettings, roundRobinMembers: nextRr });
      setConfirmRemoveId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить сотрудника.");
    } finally {
      setBusyMemberId(null);
    }
  }

  function copyUrl() {
    if (!createdUrl) return;
    void navigator.clipboard.writeText(createdUrl).then(() => {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    });
  }

  return (
    <div className="space-y-5">
      {/* Безлимитные сотрудники баннер + кнопка приглашения */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 px-4 py-3.5">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-zinc-200 bg-white text-[#cf0234]">
            <Users className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[13.5px] font-semibold text-zinc-950">
              <span>Безлимитные сотрудники · $0 за нового менеджера</span>
            </p>
            <p className="text-[12px] text-zinc-500">
              <span>
                Приглашайте менеджеров и РОПов по ссылке — ИИ-функции CRM работают из общего пула SC
              </span>
            </p>
          </div>
        </div>

        {canManageTeam ? (
          <button
            type="button"
            onClick={() => {
              setInviteOpen((prev) => !prev);
              setError("");
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#cf0234] px-3.5 text-[13px] font-medium text-white hover:bg-[#b5022d]"
          >
            <Plus className="h-4 w-4" />
            <span>Пригласить сотрудника</span>
          </button>
        ) : null}
      </div>

      {/* Форма создания приглашения */}
      {inviteOpen && canManageTeam ? (
        <form
          onSubmit={(e) => void handleCreateInvite(e)}
          className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs"
        >
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-2 text-[13.5px] font-semibold text-zinc-950">
              <UserPlus className="h-4 w-4 text-[#cf0234]" />
              <span>Новое приглашение по ссылке</span>
            </p>
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1">
              <span className="text-[12px] font-medium text-zinc-600">Email сотрудника *</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="manager@company.com"
                className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none focus:border-zinc-900"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-[12px] font-medium text-zinc-600">Имя сотрудника</span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Иван Петров"
                className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none focus:border-zinc-900"
              />
            </label>

            <label className="grid gap-1">
              <span className="text-[12px] font-medium text-zinc-600">Роль в CRM</span>
              <select
                value={canInviteRop ? role : "manager"}
                disabled={!canInviteRop}
                onChange={(e) => setRole(e.target.value === "rop" ? "rop" : "manager")}
                className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none disabled:bg-zinc-50"
              >
                <option value="manager">Менеджер (CRM и Чаты)</option>
                {canInviteRop ? (
                  <option value="rop">РОП (Дашборд, CRM, Аналитика, Чаты)</option>
                ) : null}
              </select>
            </label>

            {role === "manager" || !canInviteRop ? (
              <label className="grid gap-1">
                <span className="text-[12px] font-medium text-zinc-600">Видимость сделок</span>
                <select
                  value={crmScope}
                  onChange={(e) => setCrmScope(e.target.value as CrmScope)}
                  className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none"
                >
                  <option value="own_and_unassigned">Свои + нераспределённые</option>
                  <option value="own_only">Только свои</option>
                  <option value="all">Все сделки</option>
                </select>
              </label>
            ) : (
              <label className="grid gap-1">
                <span className="text-[12px] font-medium text-zinc-600">Видимость сделок</span>
                <input
                  type="text"
                  disabled
                  value="Все сделки (РОП)"
                  className="h-9 rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-[13px] text-zinc-500"
                />
              </label>
            )}

            <label className="grid gap-1 sm:col-span-2">
              <span className="text-[12px] font-medium text-zinc-600">
                Внутренний SIP-номер (опционально)
              </span>
              <input
                type="text"
                value={sipExtension}
                onChange={(e) => setSipExtension(e.target.value)}
                placeholder="Например: 102"
                className="h-9 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] outline-none focus:border-zinc-900"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            {role === "manager" || !canInviteRop ? (
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-zinc-700">
                <input
                  type="checkbox"
                  checked={canExportCsv}
                  onChange={(e) => setCanExportCsv(e.target.checked)}
                  className="h-4 w-4 accent-[#cf0234]"
                />
                <span>Разрешить экспорт CSV</span>
              </label>
            ) : null}

            <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-zinc-700">
              <input
                type="checkbox"
                checked={addToRoundRobin}
                onChange={(e) => setAddToRoundRobin(e.target.checked)}
                className="h-4 w-4 accent-[#cf0234]"
              />
              <span>Добавить в очередь Round-Robin</span>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creatingInvite}
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-zinc-950 px-4 text-[13px] font-medium text-white hover:bg-zinc-800 disabled:opacity-60"
            >
              {creatingInvite ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
              <span>Создать ссылку</span>
            </button>
          </div>
        </form>
      ) : null}

      {/* Готовая ссылка для копирования */}
      {createdUrl ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-semibold text-emerald-950">
              <span>Ссылка-приглашение готова</span>
            </p>
            <button
              type="button"
              onClick={copyUrl}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-[12px] font-medium text-emerald-900 hover:bg-emerald-50"
            >
              {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedUrl ? "Скопировано" : "Копировать ссылку"}</span>
            </button>
          </div>
          <p className="mt-2 break-all rounded-lg border border-emerald-200/80 bg-white px-3 py-2 font-mono text-[12px] text-zinc-800">
            {createdUrl}
          </p>
          <p className="mt-1.5 text-[11.5px] text-emerald-900/80">
            <span>Отправьте ссылку сотруднику в WhatsApp или Telegram — действует 7 дней.</span>
          </p>
        </div>
      ) : null}

      {/* Тумблер Round-Robin */}
      <div className="flex items-center justify-between gap-4 rounded-2xl border border-zinc-200/80 bg-zinc-50/60 p-4">
        <div>
          <p className="text-[14px] font-semibold text-zinc-950">
            <span>Автораспределение входящих сделок (Round-Robin)</span>
          </p>
          <p className="mt-0.5 text-[12.5px] text-zinc-500">
            <span>
              Новые заявки с сайтов, квизов и агентов автоматически распределяются по очереди
            </span>
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={rrEnabled}
          disabled={!canManageTeam}
          onClick={() => setRrEnabled((prev) => !prev)}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
            rrEnabled ? "bg-[#cf0234]" : "bg-zinc-300"
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
              rrEnabled ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
      </div>

      {/* Участники команды */}
      <div>
        <div className="flex items-center justify-between">
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>Участники команды и права</span>
          </h3>
          {canManageTeam ? (
            <button
              type="button"
              disabled={savingTeam}
              onClick={() => void handleSaveRoundRobin()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#cf0234] px-3 text-[12px] font-medium text-white hover:bg-[#b5022d] disabled:opacity-60"
            >
              {savingTeam ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>Сохранить очередь</span>
            </button>
          ) : null}
        </div>

        <div className="mt-2.5 space-y-2">
          {members.map((member) => {
            const memberRole: TeamRole = member.teamRole ?? (member.role === "owner" ? "owner" : "full_delegate");
            const rrEntry = rrMembers.find((r) => r.userId === member.userId);
            const inQueue = rrEntry ? rrEntry.active : true;
            const editable = canManageTeam && canModifyTeamMember(actorRole, memberRole, undefined, isPlatformAdmin);

            return (
              <div
                key={member.userId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-white px-4 py-3"
              >
                <div className="min-w-[180px] flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-[13.5px] font-medium text-zinc-950">
                      <span>{member.name}</span>
                    </p>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-medium ${
                        memberRole === "owner"
                          ? "bg-zinc-900 text-white"
                          : memberRole === "rop"
                            ? "bg-rose-50 text-[#cf0234]"
                            : "bg-zinc-100 text-zinc-700"
                      }`}
                    >
                      <span>{teamRoleLabel(memberRole)}</span>
                    </span>
                    {member.sipExtension ? (
                      <span className="rounded-md border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[10.5px] text-zinc-600">
                        <span>SIP {member.sipExtension}</span>
                      </span>
                    ) : null}
                  </div>
                  {member.email ? (
                    <p className="mt-0.5 truncate text-[12px] text-zinc-500">{member.email}</p>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {memberRole === "manager" ? (
                    editable ? (
                      <select
                        aria-label={`Видимость сделок для ${member.name}`}
                        disabled={busyMemberId === member.userId}
                        value={member.crmScope ?? "own_and_unassigned"}
                        onChange={(e) =>
                          void handlePatchMember(member.userId, {
                            crmScope: e.target.value as CrmScope,
                          })
                        }
                        className="h-8 rounded-lg border border-zinc-200 bg-white px-2 text-[12px] text-zinc-700 outline-none"
                      >
                        <option value="own_and_unassigned">Свои + нераспределённые</option>
                        <option value="own_only">Только свои</option>
                        <option value="all">Все сделки</option>
                      </select>
                    ) : (
                      <span className="text-[12px] text-zinc-500">
                        <span>{crmScopeLabel(member.crmScope ?? "own_and_unassigned")}</span>
                      </span>
                    )
                  ) : null}

                  {memberRole === "manager" ? (
                    <label className="flex items-center gap-1.5 text-[12px] text-zinc-600">
                      <input
                        type="checkbox"
                        disabled={!editable || busyMemberId === member.userId}
                        checked={Boolean(member.canExportCsv)}
                        onChange={(e) =>
                          void handlePatchMember(member.userId, {
                            canExportCsv: e.target.checked,
                          })
                        }
                        className="h-3.5 w-3.5 accent-[#cf0234]"
                      />
                      <span>CSV</span>
                    </label>
                  ) : null}

                  <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-zinc-600">
                    <input
                      type="checkbox"
                      disabled={!canManageTeam}
                      checked={inQueue}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setRrMembers((prev) => {
                          const exists = prev.some((m) => m.userId === member.userId);
                          if (!exists) {
                            return [
                              ...prev,
                              {
                                userId: member.userId,
                                name: member.name,
                                email: member.email,
                                active: checked,
                              },
                            ];
                          }
                          return prev.map((m) =>
                            m.userId === member.userId ? { ...m, active: checked } : m,
                          );
                        });
                      }}
                      className="h-3.5 w-3.5 accent-[#cf0234]"
                    />
                    <span>В очереди</span>
                  </label>

                  {editable ? (
                    confirmRemoveId === member.userId ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busyMemberId === member.userId}
                          onClick={() => void handleRemoveMember(member.userId)}
                          className="h-7 rounded-lg bg-[#cf0234] px-2.5 text-[11.5px] font-medium text-white"
                        >
                          <span>Удалить</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveId(null)}
                          className="h-7 px-2 text-[11.5px] text-zinc-500"
                        >
                          <span>Отмена</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        title="Удалить сотрудника из команды"
                        onClick={() => setConfirmRemoveId(member.userId)}
                        className="grid h-7 w-7 place-items-center rounded-lg border border-zinc-200 bg-white text-zinc-400 hover:border-rose-200 hover:text-[#cf0234]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Ожидают подключения */}
      {canManageTeam ? (
        <div>
          <div className="flex items-center justify-between">
            <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">
              <span>Ожидают подключения</span>
            </h3>
            {loadingInvites ? <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-400" /> : null}
          </div>

          {invites.length === 0 ? (
            <p className="mt-2 rounded-xl border border-dashed border-zinc-200 px-4 py-3 text-[12.5px] text-zinc-500">
              <span>Активных приглашений нет.</span>
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              {invites.map((invite) => (
                <div
                  key={invite.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/40 px-4 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-zinc-900">
                      <span>{invite.displayName ? `${invite.displayName} · ${invite.email}` : invite.email}</span>
                    </p>
                    <p className="text-[11.5px] text-zinc-500">
                      <span>{teamRoleLabel(invite.role)}</span>
                      {invite.role === "manager" ? (
                        <span> · {crmScopeLabel(invite.crmScope)}</span>
                      ) : null}
                      <span> · до {new Date(invite.expiresAt).toLocaleDateString("ru-RU")}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyInviteId === invite.id}
                    onClick={() => void handleRevokeInvite(invite.id)}
                    className="h-8 rounded-lg border border-zinc-200 bg-white px-3 text-[12px] font-medium text-zinc-700 hover:border-rose-200 hover:text-[#cf0234] disabled:opacity-50"
                  >
                    <span>Отозвать</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {notice ? <p className="text-[12.5px] font-medium text-emerald-700">{notice}</p> : null}
      {error ? <p className="text-[12.5px] font-medium text-[#cf0234]">{error}</p> : null}
    </div>
  );
}
