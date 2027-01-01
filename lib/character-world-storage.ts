import { currentDefaultName } from "./old-default-names";
import { loadCharacters } from "./character-storage";
import { loadChatContacts } from "./chat-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { Character } from "./character-types";
import type { MomentComment, MomentLike, MomentPost } from "./moments-types";

const CHARACTER_WORLDS_KEY = "ai_phone_character_worlds_v1";
const CHARACTERS_KEY = "ai_phone_characters_v1";
export const CHARACTER_WORLDS_UPDATED_EVENT = "character-worlds-updated";
export const DEFAULT_CHARACTER_WORLD_ID = "world_default";
const DEFAULT_CHARACTER_WORLD_NAME = "預設世界";

/** 沒取過名字的預設世界：這個名字不算世界觀，不送給角色 */
export const isUnnamedWorld = (group: Pick<CharacterWorldGroup, "id" | "name">): boolean => group.id === DEFAULT_CHARACTER_WORLD_ID && group.name === DEFAULT_CHARACTER_WORLD_NAME;

registerKvMigration(CHARACTER_WORLDS_KEY);

export type CharacterWorldRelation = {
    id: string;
    fromCharacterId: string;
    toCharacterId: string;
    label: string;
};

export type CharacterWorldGroup = {
    id: string;
    name: string;
    description: string;
    memberIds: string[];
    relations: CharacterWorldRelation[];
    createdAt: string;
    updatedAt: string;
};

function isBrowser(): boolean {
    return typeof window !== "undefined";
}

function generateId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function dispatchUpdated(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(CHARACTER_WORLDS_UPDATED_EVENT));
    }
}

function createDefaultGroup(memberIds: string[], now = new Date().toISOString()): CharacterWorldGroup {
    return {
        id: DEFAULT_CHARACTER_WORLD_ID,
        name: DEFAULT_CHARACTER_WORLD_NAME,
        description: "",
        memberIds,
        relations: [],
        createdAt: now,
        updatedAt: now,
    };
}

function parseGroups(raw: string | null): CharacterWorldGroup[] {
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

/** 讀不到角色清單時回 null。真的刪光了存的是 []，那是空的，不是讀不到。 */
function readCharacters(): Character[] | null {
    const characters = loadCharacters();
    return characters.length > 0 || kvGet(CHARACTERS_KEY)?.trim() === "[]" ? characters : null;
}

/** known 是 null（清單讀不到）時不知道誰被刪了：成員和關係都留著 */
function normalizeGroups(groups: CharacterWorldGroup[], known: Character[] | null): { groups: CharacterWorldGroup[]; changed: boolean } {
    const now = new Date().toISOString();
    const characters = known ?? [];
    const validIds = known && new Set(known.map(character => character.id));
    const assigned = new Set<string>();
    let changed = false;

    let normalized = groups
        .filter(group => group && typeof group.id === "string" && typeof group.name === "string")
        .map((group): CharacterWorldGroup => {
            const members: string[] = [];
            for (const memberId of Array.isArray(group.memberIds) ? group.memberIds : []) {
                if ((validIds && !validIds.has(memberId)) || assigned.has(memberId)) {
                    changed = true;
                    continue;
                }
                assigned.add(memberId);
                members.push(memberId);
            }

            const memberSet = new Set(members);
            const relations = (Array.isArray(group.relations) ? group.relations : [])
                .filter(relation => (
                    relation
                    && typeof relation.id === "string"
                    && typeof relation.fromCharacterId === "string"
                    && typeof relation.toCharacterId === "string"
                    && typeof relation.label === "string"
                    && relation.label.trim()
                    && memberSet.has(relation.fromCharacterId)
                    && memberSet.has(relation.toCharacterId)
                    && relation.fromCharacterId !== relation.toCharacterId
                ))
                .map(relation => ({
                    ...relation,
                    label: relation.label.trim(),
                }));

            if (relations.length !== (Array.isArray(group.relations) ? group.relations.length : 0)) changed = true;

            return {
                id: group.id,
                name: (group.id === DEFAULT_CHARACTER_WORLD_ID ? currentDefaultName(group.name.trim()) : group.name.trim()) || "未命名世界",
                description: typeof group.description === "string" ? group.description.trim() : "",
                memberIds: members,
                relations,
                createdAt: group.createdAt || now,
                updatedAt: group.updatedAt || now,
            };
        });

    if (normalized.length === 0) {
        changed = true;
        normalized = [createDefaultGroup(characters.map(character => character.id), now)];
        return { groups: normalized, changed };
    }

    let defaultGroup = normalized.find(group => group.id === DEFAULT_CHARACTER_WORLD_ID);
    if (!defaultGroup) {
        changed = true;
        defaultGroup = createDefaultGroup([], now);
        normalized = [defaultGroup, ...normalized];
    }

    const missingIds = characters.map(character => character.id).filter(id => !assigned.has(id));
    if (missingIds.length > 0) {
        changed = true;
        defaultGroup.memberIds = [...defaultGroup.memberIds, ...missingIds];
        defaultGroup.updatedAt = now;
    }

    return { groups: normalized, changed };
}

export function loadCharacterWorldGroups(): CharacterWorldGroup[] {
    const characters = readCharacters();
    const { groups, changed } = normalizeGroups(parseGroups(kvGet(CHARACTER_WORLDS_KEY)), characters);
    if (changed && characters && isBrowser()) {
        kvSet(CHARACTER_WORLDS_KEY, JSON.stringify(groups));
    }
    return groups;
}

export function saveCharacterWorldGroups(groups: CharacterWorldGroup[]): void {
    const { groups: normalized } = normalizeGroups(groups, readCharacters());
    if (!isBrowser()) return;
    kvSet(CHARACTER_WORLDS_KEY, JSON.stringify(normalized));
    dispatchUpdated();
}

export function createCharacterWorldGroup(name: string): CharacterWorldGroup {
    const groups = loadCharacterWorldGroups();
    const now = new Date().toISOString();
    const group: CharacterWorldGroup = {
        id: generateId("world"),
        name: name.trim() || "新的世界",
        description: "",
        memberIds: [],
        relations: [],
        createdAt: now,
        updatedAt: now,
    };
    saveCharacterWorldGroups([...groups, group]);
    return group;
}

export function renameCharacterWorldGroup(groupId: string, name: string): void {
    const now = new Date().toISOString();
    saveCharacterWorldGroups(loadCharacterWorldGroups().map(group =>
        group.id === groupId
            ? { ...group, name: name.trim() || group.name, updatedAt: now }
            : group
    ));
}

export function updateCharacterWorldDescription(groupId: string, description: string): void {
    const now = new Date().toISOString();
    saveCharacterWorldGroups(loadCharacterWorldGroups().map(group =>
        group.id === groupId
            ? { ...group, description, updatedAt: now }
            : group
    ));
}

export function deleteCharacterWorldGroup(groupId: string): void {
    if (groupId === DEFAULT_CHARACTER_WORLD_ID) return;
    const groups = loadCharacterWorldGroups();
    const target = groups.find(group => group.id === groupId);
    if (!target) return;
    const now = new Date().toISOString();
    saveCharacterWorldGroups(groups
        .filter(group => group.id !== groupId)
        .map(group => group.id === DEFAULT_CHARACTER_WORLD_ID
            // 兩個人一起搬回去，他們之間的關係也一起
            ? { ...group, memberIds: [...group.memberIds, ...target.memberIds], relations: [...group.relations, ...target.relations], updatedAt: now }
            : group
        ));
}

export function moveCharacterToWorld(characterId: string, groupId: string): void {
    const groups = loadCharacterWorldGroups();
    if (!groups.some(group => group.id === groupId)) return; // 目的地已經不在：留在原本的世界
    const now = new Date().toISOString();
    saveCharacterWorldGroups(groups.map(group => {
        const nextMemberIds = group.memberIds.filter(id => id !== characterId);
        const receivesMember = group.id === groupId;
        const memberIds = receivesMember ? [...nextMemberIds, characterId] : nextMemberIds;
        const memberSet = new Set(memberIds);
        return {
            ...group,
            memberIds,
            relations: group.relations.filter(relation =>
                memberSet.has(relation.fromCharacterId) && memberSet.has(relation.toCharacterId)
            ),
            updatedAt: receivesMember || nextMemberIds.length !== group.memberIds.length ? now : group.updatedAt,
        };
    }));
}

/** 同方向、同文字的關係只算一條。只給提示詞用，不改存好的資料。 */
export function uniqueCharacterRelations(relations: readonly CharacterWorldRelation[]): CharacterWorldRelation[] {
    const seen = new Set<string>();
    return relations.filter(relation => {
        const key = JSON.stringify([relation.fromCharacterId, relation.toCharacterId, relation.label.trim()]);
        return !seen.has(key) && Boolean(seen.add(key));
    });
}

export function addCharacterWorldRelation(groupId: string, fromCharacterId: string, toCharacterId: string, label: string): void {
    const trimmedLabel = label.trim();
    if (!trimmedLabel || fromCharacterId === toCharacterId) return;
    const now = new Date().toISOString();
    saveCharacterWorldGroups(loadCharacterWorldGroups().map(group => {
        if (group.id !== groupId) return group;
        const memberSet = new Set(group.memberIds);
        if (!memberSet.has(fromCharacterId) || !memberSet.has(toCharacterId)) return group;
        if (group.relations.some(relation =>
            relation.fromCharacterId === fromCharacterId && relation.toCharacterId === toCharacterId && relation.label.trim() === trimmedLabel
        )) return group;
        return {
            ...group,
            relations: [
                ...group.relations,
                {
                    id: generateId("relation"),
                    fromCharacterId,
                    toCharacterId,
                    label: trimmedLabel,
                },
            ],
            updatedAt: now,
        };
    }));
}

/** 一次存好：把 moveIds 放進這個世界、再把關係連上（同方向同文字的不重複）。from 是 to 的 label。 */
export function linkCharactersInWorld(groupId: string, moveIds: readonly string[], relations: readonly { from: string; to: string; label: string }[]): void {
    const now = new Date().toISOString();
    const moving = new Set(moveIds);
    saveCharacterWorldGroups(loadCharacterWorldGroups().map(group => {
        const rest = group.memberIds.filter(id => !moving.has(id));
        if (group.id !== groupId) {
            if (rest.length === group.memberIds.length) return group;
            return { ...group, memberIds: rest, relations: group.relations.filter(r => !moving.has(r.fromCharacterId) && !moving.has(r.toCharacterId)), updatedAt: now };
        }
        const memberIds = [...rest, ...moving];
        const members = new Set(memberIds);
        const added = relations
            .map(r => ({ id: generateId("relation"), fromCharacterId: r.from, toCharacterId: r.to, label: r.label.trim() }))
            .filter(r => r.label && r.fromCharacterId !== r.toCharacterId && members.has(r.fromCharacterId) && members.has(r.toCharacterId));
        return { ...group, memberIds, relations: [...group.relations, ...uniqueCharacterRelations([...group.relations, ...added]).filter(r => added.includes(r))], updatedAt: now };
    }));
}

export function deleteCharacterWorldRelation(groupId: string, relationId: string): void {
    const now = new Date().toISOString();
    saveCharacterWorldGroups(loadCharacterWorldGroups().map(group =>
        group.id === groupId
            ? { ...group, relations: group.relations.filter(relation => relation.id !== relationId), updatedAt: now }
            : group
    ));
}

export function getCharacterWorldGroupId(characterId: string): string | null {
    return loadCharacterWorldGroups().find(group => group.memberIds.includes(characterId))?.id ?? null;
}

export function getCharacterWorldGroup(characterId: string): CharacterWorldGroup | null {
    return loadCharacterWorldGroups().find(group => group.memberIds.includes(characterId)) ?? null;
}

export function areCharactersInSameWorld(firstCharacterId: string, secondCharacterId: string): boolean {
    if (!firstCharacterId || !secondCharacterId) return false;
    if (firstCharacterId === secondCharacterId) return true;
    const firstGroupId = getCharacterWorldGroupId(firstCharacterId);
    const secondGroupId = getCharacterWorldGroupId(secondCharacterId);
    return Boolean(firstGroupId && secondGroupId && firstGroupId === secondGroupId);
}

export function canCharacterSeeMomentPost(post: MomentPost, viewerCharacterId: string): boolean {
    if (post.authorType === "user") return post.visibility.includes(viewerCharacterId);
    if (post.authorId === viewerCharacterId) return true;
    return post.visibility.includes(viewerCharacterId) && areCharactersInSameWorld(post.authorId, viewerCharacterId);
}

export function isMomentRealCharacterAllowedForViewer(viewerCharacterId: string, targetCharacterId: string): boolean {
    return areCharactersInSameWorld(viewerCharacterId, targetCharacterId);
}

export function isMomentRealCharacterAllowedForPost(post: MomentPost, targetCharacterId: string, anchorCharacterId?: string): boolean {
    if (post.authorType === "character") {
        return areCharactersInSameWorld(post.authorId, targetCharacterId);
    }
    if (anchorCharacterId) {
        return areCharactersInSameWorld(anchorCharacterId, targetCharacterId);
    }
    return post.visibility.includes(targetCharacterId);
}

export function isMomentCommentVisibleToCharacter(post: MomentPost, comment: MomentComment, viewerCharacterId: string): boolean {
    if (!canCharacterSeeMomentPost(post, viewerCharacterId)) return false;

    // 回覆要作者和被回覆的人都看得見，這裡先看被回覆的人
    if (comment.replyToAuthorType === "character" && comment.replyToAuthorId
        && !areCharactersInSameWorld(viewerCharacterId, comment.replyToAuthorId)) {
        return false;
    }

    if (comment.authorType === "user") return true;

    if (comment.authorType === "character" && !areCharactersInSameWorld(viewerCharacterId, comment.authorId)) {
        return false;
    }

    if (comment.authorType === "npc" && post.authorType === "character" && !areCharactersInSameWorld(viewerCharacterId, post.authorId)) {
        return false;
    }

    return true;
}

export function getVisibleMomentCommentsForCharacter(post: MomentPost, viewerCharacterId: string, comments: MomentComment[]): MomentComment[] {
    return comments.filter(comment => isMomentCommentVisibleToCharacter(post, comment, viewerCharacterId));
}

export function getVisibleMomentLikesForCharacter(post: MomentPost, viewerCharacterId: string, likes: MomentLike[]): MomentLike[] {
    if (!canCharacterSeeMomentPost(post, viewerCharacterId)) return [];
    return likes.filter(like => {
        if (like.authorType === "user") return true;
        if (like.authorType === "character") return areCharactersInSameWorld(viewerCharacterId, like.authorId);
        if (post.authorType === "character") return areCharactersInSameWorld(viewerCharacterId, post.authorId);
        return true;
    });
}

/** 群聊裡同一個世界的成員：世界觀、同世界角色、關係線只寫一份，每個人自己那段只留和他有關的簡介（briefOnly）。只有一個人在的世界不用抽 */
export function formatSharedRelationsForPrompt(characterIds: readonly string[]): { text: string; sharedIds: Set<string> } {
    const sharedIds = new Set<string>(), parts: string[] = [], nameById = new Map(loadCharacters().map(character => [character.id, character.name]));
    for (const group of loadCharacterWorldGroups()) {
        const here = characterIds.filter(id => group.memberIds.includes(id));
        if (here.length < 2) continue;
        const text = formatCharacterRelationsForPrompt(here[0], "shared");
        if (!text) continue;
        here.forEach(id => sharedIds.add(id));
        parts.push(here.length === characterIds.length ? text : `${here.map(id => nameById.get(id)).filter(Boolean).join("、")}在同一個世界：\n${text}`);
    }
    return { text: parts.join("\n\n"), sharedIds };
}

export function formatCharacterRelationsForPrompt(characterId: string, part: "all" | "shared" | "briefs" = "all"): string {
    const groups = loadCharacterWorldGroups();
    const group = groups.find(item => item.memberIds.includes(characterId)) ?? null;
    if (!group) return "";
    const worldDescription = group.description.trim();
    const hasWorldSetup = groups.length > 1 || group.id !== DEFAULT_CHARACTER_WORLD_ID || group.relations.length > 0 || Boolean(worldDescription);
    if (!hasWorldSetup) return "";

    const characters = loadCharacters();
    const nameById = new Map(characters.map(character => [character.id, character.name]));
    // 標註哪些同世界角色已是使用者好友——供「推薦聯絡人」判斷是否還需要發名片
    const contactIds = new Set(loadChatContacts().map(contact => contact.characterId));
    const memberNames = group.memberIds
        .filter(memberId => part === "shared" || memberId !== characterId)
        .map(memberId => {
            const name = nameById.get(memberId);
            if (!name) return null;
            return contactIds.has(memberId) ? `${name}（已是使用者好友）` : name;
        })
        .filter((name): name is string => Boolean(name));

    const lines: string[] = [];
    if (!isUnnamedWorld(group)) lines.push(`當前世界觀：${group.name}。`);
    if (worldDescription) {
        lines.push(`世界觀描述：${worldDescription}`);
    }
    if (memberNames.length > 0 && (groups.length > 1 || group.id !== DEFAULT_CHARACTER_WORLD_ID || worldDescription)) {
        lines.push(`同世界角色：${memberNames.join("、")}。`);
    }

    for (const relation of uniqueCharacterRelations(group.relations)) {
        const fromName = nameById.get(relation.fromCharacterId);
        const toName = nameById.get(relation.toCharacterId);
        if (!fromName || !toName) continue;
        lines.push(`${fromName}是${toName}的${relation.label}。`);
    }

    if (part === "shared") return lines.join("\n");
    if (part === "briefs") lines.length = 0;
    // 一跳視角簡介：與 viewer 拉過線的角色，附上各自的簡量人設，
    // 讓 viewer 生成時「知道對方是誰」，避免對方在其口中/筆下 OOC。
    // 沒有簡介的角色自然跳過（未生成時行為與舊版一致）。
    const characterById = new Map(characters.map(character => [character.id, character]));
    const counterpartIds = new Set<string>();
    for (const relation of group.relations) {
        if (relation.fromCharacterId === characterId) counterpartIds.add(relation.toCharacterId);
        else if (relation.toCharacterId === characterId) counterpartIds.add(relation.fromCharacterId);
    }
    const briefLines: string[] = [];
    for (const counterpartId of counterpartIds) {
        const counterpart = characterById.get(counterpartId);
        const brief = counterpart?.briefPersona?.trim();
        if (!counterpart || !brief) continue;
        briefLines.push(`- ${counterpart.name}：${brief}`);
    }
    if (briefLines.length > 0) {
        lines.push("與你有關係的角色簡介（供你在提及、轉述或與其互動時保持其人設一致）：");
        lines.push(...briefLines);
    }

    return lines.join("\n");
}
