"use client";

// 行程圖示：存檔裡仍然是原本的 emoji，這裡只負責把它畫成線條圖示；沒有對應的照原樣顯示。
import {
  Armchair, Baby, Bath, BedDouble, Bike, Bird, BookOpen, Brain, Briefcase, BriefcaseMedical, Bus, Cake, Camera, Car, ChartNoAxesColumn, Church, ClipboardList, Clapperboard, Clock,
  CloudRain, Coffee, CookingPot, Croissant, CupSoda, Dog, Drama, Dumbbell, Fish, Flower2, Footprints, Gamepad2, Gift, GraduationCap, Hammer, Headphones, Heart, Hospital, House,
  Landmark, Laptop, Leaf, Lightbulb, Mail, MapPin, MessageCircle, Mic, Moon, Mountain, Music, Newspaper, NotebookPen, Package, Palette, PawPrint, PenLine, PersonStanding, Phone, Pill, Pin,
  Pizza, Plane, Receipt, Salad, Scissors, ShieldCheck, Ship, Shirt, ShoppingBag, ShoppingCart, ShowerHead, Smartphone, Smile, Soup, Sparkles, Star, Sun, Sunrise, Target, Tent, Ticket,
  TrainFront, TreePine, Tv, Umbrella, Users, Utensils, Video, WashingMachine, Waves, Wine, Wrench, Building2, BrushCleaning, type LucideIcon,
} from "lucide-react";

const GROUPS: Array<[LucideIcon, string[]]> = [
  // 選圖示那一排
  [Pin, ["📌"]], [Briefcase, ["💼"]], [BookOpen, ["📚", "📖", "📕", "📗", "📘", "📙"]], [Laptop, ["💻", "🖥", "⌨", "👨‍💻", "👩‍💻", "🧑‍💻"]], [Footprints, ["🏃", "👟", "👣"]], [Dumbbell, ["🏋", "💪"]],
  [Utensils, ["🍽", "🍴", "🥢"]], [Coffee, ["☕", "🍵", "🫖"]], [Clapperboard, ["🎬", "🎥", "🎞", "🍿"]], [Gamepad2, ["🎮", "🕹", "👾"]], [Music, ["🎵", "🎶", "🎼", "🎹", "🎸", "🎻"]], [ShoppingCart, ["🛒"]],
  [ShoppingBag, ["🛍"]], [Plane, ["✈", "🛫", "🛬"]], [Hospital, ["🏥"]], [Phone, ["📞", "☎"]], [Moon, ["💤", "🌙", "🌛", "🌜", "🌃"]], [Heart, ["❤", "💕", "💖", "💗", "💓", "💞", "💘", "🩷", "🧡", "💛", "💚", "💙", "🤍", "💑"]], [Cake, ["🎂", "🍰", "🧁"]],
  [Palette, ["🎨"]], [BrushCleaning, ["🧹", "🧽", "🧼"]], [PawPrint, ["🐾", "🐈", "🐱"]],
  // AI 排的行程常用的
  [BedDouble, ["🛏", "😴", "🛌"]], [ShowerHead, ["🚿"]], [Bath, ["🛁", "🛀", "♨"]], [House, ["🏠", "🏡"]], [Building2, ["🏢", "🏬"]], [Landmark, ["🏛", "🏦"]], [Church, ["⛪"]],
  [Bus, ["🚌", "🚍", "🚎"]], [TrainFront, ["🚇", "🚆", "🚄", "🚅", "🚈", "🚊", "🚉"]], [Car, ["🚗", "🚕", "🚙", "🚘", "🚖"]], [Bike, ["🚲", "🛵", "🏍", "🚴"]], [Ship, ["🚢", "⛴", "🛳"]], [PersonStanding, ["🚶", "🧍"]],
  [CookingPot, ["🍳", "🥘", "🧑‍🍳", "👨‍🍳", "👩‍🍳"]], [Soup, ["🍜", "🍲", "🥣", "🍚", "🍛"]], [Salad, ["🥗", "🥬"]], [Pizza, ["🍕"]], [Croissant, ["🥐", "🍞", "🥪"]], [CupSoda, ["🥤", "🧋"]], [Wine, ["🍷", "🍸", "🥂", "🍺", "🍻", "🥃"]], [Fish, ["🐟", "🎣"]],
  [ClipboardList, ["📋", "✅", "☑", "🗒"]], [NotebookPen, ["📝", "📓", "📔"]], [PenLine, ["✍", "✏", "🖊", "🖋"]], [ChartNoAxesColumn, ["📊", "📈", "📉"]], [Users, ["👥", "🤝", "👨‍👩‍👧", "👫", "👭", "👬"]], [GraduationCap, ["🎓", "🏫"]],
  [Headphones, ["🎧"]], [Mic, ["🎤", "🎙"]], [Tv, ["📺"]], [Video, ["📹"]], [Camera, ["📷", "📸"]], [Smartphone, ["📱"]], [MessageCircle, ["💬", "🗨"]], [Mail, ["✉", "📧", "📩", "💌", "📮"]], [Newspaper, ["📰"]], [Drama, ["🎭"]], [Ticket, ["🎫", "🎟"]],
  [Gift, ["🎁"]], [Package, ["📦"]], [Receipt, ["🧾"]], [Target, ["🎯"]], [Lightbulb, ["💡"]], [Brain, ["🧠"]], [Wrench, ["🔧", "🛠"]], [Hammer, ["🔨"]], [ShieldCheck, ["🛡"]], [Scissors, ["✂", "💇"]],
  [Shirt, ["👕", "👔", "👗"]], [WashingMachine, ["🧺"]], [Pill, ["💊"]], [BriefcaseMedical, ["🩺", "💉"]], [Baby, ["👶"]], [Dog, ["🐕", "🐶", "🦮"]], [Bird, ["🐦"]], [Armchair, ["🛋"]],
  [Sun, ["☀", "🌞"]], [Sunrise, ["🌅", "🌄", "🌇"]], [CloudRain, ["🌧"]], [Umbrella, ["☂", "☔", "🏖"]], [Waves, ["🌊", "🏊"]], [Mountain, ["⛰", "🏔", "🥾"]], [Tent, ["🏕", "⛺"]], [TreePine, ["🌲", "🌳", "🏞"]], [Leaf, ["🌿", "🍃", "🌱", "🪴"]], [Flower2, ["🌸", "🌷", "🌹", "🌺", "🌻", "💐", "🧘"]],
  [MapPin, ["📍"]], [Clock, ["⏰", "🕐", "⏱", "🕰"]], [Star, ["⭐", "🌟"]], [Sparkles, ["✨"]], [Smile, ["😊", "🙂", "😄"]],
];

const ICONS = new Map(GROUPS.flatMap(([icon, list]) => list.map(emoji => [emoji, icon] as const)));

/** 同一個 emoji 有沒有帶樣式符號、膚色、性別，都算同一個 */
const plain = (emoji: string) => emoji.replace(/\uFE0F|[\u{1F3FB}-\u{1F3FF}]|\u200D[♀♂]/gu, "");

export function EventIcon({ emoji, size, className }: { emoji: string; size: number; className?: string }) {
  const Icon = ICONS.get(plain(emoji));
  return Icon ? <Icon size={size} strokeWidth={1.6} className={className} aria-hidden="true" /> : <>{emoji}</>;
}
