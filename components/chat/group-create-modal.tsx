"use client";

import { useRef, useState } from "react";
import { loadChatContacts } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { orderCharacters } from "@/lib/character-view";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { Character } from "@/lib/character-types";
import { Input } from "@/components/ui/form";
import { addFriend } from "@/lib/add-friend";
import { NameInitial } from "./name-initial";

type GroupCreateModalProps = {
    onClose: () => void;
    onCreate: (groupName: string, participantIds: string[], isSpectator: boolean) => void;
};

export function GroupCreateModal({ onClose, onCreate }: GroupCreateModalProps) {
    const [step, setStep] = useState<"pick" | "name">("pick");
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [groupName, setGroupName] = useState("");
    const [isSpectator, setIsSpectator] = useState(false);

    const createdRef = useRef(false);

    const contacts = loadChatContacts();
    const chars = loadCharacters();

    const friendIds = new Set(contacts.map(c => c.characterId));
    // 好友在前（自訂過角色順序就照自訂的）；角色建好了但還沒加好友的也列出來，按建立時才加好友
    const people = orderCharacters([
        ...contacts.flatMap(c => chars.find(ch => ch.id === c.characterId) ?? []),
        ...chars.filter(ch => !friendIds.has(ch.id)),
    ]);

    const toggle = (id: string) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const selectedChars = [...selectedIds]
        .map(id => chars.find(c => c.id === id))
        .filter(Boolean) as Character[];
    const newFriends = selectedChars.filter(c => !friendIds.has(c.id));

    const userName = resolveUserIdentity(undefined, "group_chat")?.name || "我";
    const defaultName = isSpectator
        ? selectedChars.map(c => c.name).join("、")
        : [...selectedChars.map(c => c.name), userName].join("、");

    const create = () => {
        if (createdRef.current) return;
        // 選好之後可能有角色在別處被刪了：不夠兩位就回去重選
        const alive = new Set(loadCharacters().map(c => c.id));
        const ids = [...selectedIds].filter(id => alive.has(id));
        if (ids.length < 2) {
            setSelectedIds(new Set(ids));
            setStep("pick");
            return;
        }
        createdRef.current = true;
        for (const id of ids) if (!friendIds.has(id)) addFriend(id);
        onCreate(groupName.trim() || defaultName, ids, isSpectator);
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-dialog" onClick={e => e.stopPropagation()}>
                {step === "pick" ? (
                    <>
                        <span className="modal-header-title">選擇群成員</span>
                        {people.length > 0 && (
                            <div className="chat-contact-list">
                                {people.map(char => {
                                    const isSelected = selectedIds.has(char.id);
                                    return (
                                        <div
                                            key={char.id}
                                            className="chat-contact-item"
                                            onClick={() => toggle(char.id)}
                                        >
                                            <div className="chat-contact-avatar" style={isSelected ? { outline: "3px solid var(--c-success)", outlineOffset: "2px" } : undefined}>
                                                {char.avatar ? (
                                                    <img src={char.avatar} alt="" />
                                                ) : (
                                                    <NameInitial name={char.name} />
                                                )}
                                            </div>
                                            <span className="chat-contact-name">{char.name}</span>
                                            {!friendIds.has(char.id) && <span className="chat-contact-name opacity-60">未加好友</span>}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                        {selectedIds.size >= 2 && (
                            <button
                                onClick={() => setStep("name")}
                                className="ui-btn ui-btn-success w-full"
                            >
                                下一步 ({selectedIds.size} 人)
                            </button>
                        )}
                        {selectedIds.size < 2 && (
                            <>
                                <p className="ts-12 text-[var(--c-icon)] text-center m-0">
                                    {people.length < 2 ? "群聊至少要 2 位成員，先到「角色」再建一位" : "至少選擇 2 位成員"}
                                </p>
                                <button onClick={onClose} className="ui-btn ui-btn-ghost w-full">取消</button>
                            </>
                        )}
                    </>
                ) : (
                    <>
                        <span className="modal-header-title">群聊名稱</span>
                        <div className="w-full">
                            <Input
                                autoFocus
                                value={groupName}
                                onChange={e => setGroupName(e.target.value)}
                                placeholder={defaultName || "請輸入群名"}
                                className="ui-input w-full"
                            />
                        </div>
                        <div className="chat-contact-list">
                            {selectedChars.map(c => (
                                <div key={c.id} className="chat-contact-item">
                                    <div className="chat-contact-avatar">
                                        {c.avatar ? (
                                            <img src={c.avatar} alt="" />
                                        ) : (
                                            <NameInitial name={c.name} />
                                        )}
                                    </div>
                                    <span className="chat-contact-name">{c.name}</span>
                                </div>
                            ))}
                        </div>
                        {newFriends.length > 0 && (
                            <p className="w-full m-0 ts-12 text-[var(--c-text)] [overflow-wrap:anywhere]">
                                建立時會一起加為好友：{newFriends.map(c => c.name).join("、")}
                            </p>
                        )}
                        <p className="w-full m-0 ts-12 text-[var(--c-text)]">建立後他們會先開口，用 1 次 API</p>
                        <label
                            className="flex items-start gap-2 w-full cursor-pointer select-none"
                        >
                            <input
                                type="checkbox"
                                checked={isSpectator}
                                onChange={e => setIsSpectator(e.target.checked)}
                                className="float-check mt-[1px] shrink-0"
                            />
                            <span className="ts-13 text-[var(--c-text)]">
                                圍觀模式：我不加入群聊
                                <span className="block ts-12 text-[var(--c-icon)]">只圍觀他們自己聊天，你不能發言，群主是第一位成員</span>
                            </span>
                        </label>
                        <div className="flex gap-2 w-full">
                            <button
                                onClick={() => setStep("pick")}
                                className="ui-btn ui-btn-ghost flex-1"
                            >
                                返回
                            </button>
                            <button
                                onClick={create}
                                className="ui-btn ui-btn-success flex-1"
                            >
                                建立
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
