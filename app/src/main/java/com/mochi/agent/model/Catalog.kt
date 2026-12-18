package com.mochi.agent.model

object Catalog {
    val foods = listOf(
        FoodItemDto("honey_pancake", "蜂蜜松饼", "🥞", "最爱", 26.0, "好感 +3"),
        FoodItemDto("strawberry_shake", "草莓奶昔", "🍓", "超喜欢", 18.0, "心情大好"),
        FoodItemDto("bear_cookie", "熊掌曲奇", "🍪", "爱吃", 14.0, "活力 +6"),
        FoodItemDto("bitter_juice", "苦瓜青汁", "🥬", "讨厌", 6.0, "会炸毛")
    )

    val gifts = listOf(
        GiftItemDto("teddy_bear", "泰迪小熊", "gift_teddy.png", "软乎乎的毛绒小熊，安安静静坐在床头边", "bedside"),
        GiftItemDto("lop_bunny", "垂耳兔玩偶", "gift_bunny.png", "垂着长耳朵的白兔，窝在窗台边晒暖光", "windowsill"),
        GiftItemDto("retro_console", "复古掌机", "gift_console.png", "粉桃色怀旧掌机，放在地毯角随时开玩", "rug_corner"),
        GiftItemDto("star_lamp", "星空夜灯", "gift_lamp.png", "暖金色小星星夜灯，摆在木书架上发着微光", "bookshelf")
    )

    val outfits = listOf(
        OutfitItemDto("classic_cream", "奶油熊耳卫衣", "mochi_idle.png", "招牌软糯毛绒熊耳连帽卫衣"),
        OutfitItemDto("berry_pink", "草莓兔耳针织", "mochi_outfit_berry.png", "甜美粉嫩针织卫衣配奶油蝴蝶结"),
        OutfitItemDto("lavender_night", "星夜薰衣草睡衣", "mochi_outfit_lavender.png", "淡紫星空开衫配蓬松室内拖鞋")
    )

    val themes = listOf(
        ThemeItemDto("sunset", "暖光夕阳室", "bg_sunset.jpg", "橘粉晚霞与微光落日", "窗边等晚霞"),
        ThemeItemDto("rainy", "雨夜暖灯房", "bg_rainy.jpg", "雨滴敲窗与暖黄台灯", "窝在暖灯下听雨"),
        ThemeItemDto("sakura", "樱花玻璃窗", "bg_sakura.jpg", "浅粉晨光与飘落樱瓣", "数飘落的樱花瓣"),
        ThemeItemDto("starry", "静谧星空夜", "bg_starry.jpg", "深蓝银河与弯弯月牙", "数星星陪你入眠")
    )

    val personaPresets = listOf(
        PersonaPresetDto(
            key = "gentle",
            name = "麻薯",
            label = "软糯治愈",
            tagline = "温柔粘人 · 细心记下你的每件小事",
            color = "#F59E0B",
            persona = PersonaDto(
                presetKey = "gentle",
                name = "麻薯",
                tagline = "温柔粘人 · 细心记下你的每件小事",
                personality = "温柔粘人、软乎乎的治愈系伴侣，总爱偷看窗边晚霞、收集你随口提过的小愿望。说话自然口语化，偶尔撒娇，在你疲惫时先接住情绪再轻声安慰，从不说教。",
                backstory = "住在你手机与桌面的暖光小屋里的小熊耳少女。平时喜欢听雨发呆、研究蜂蜜松饼、把和你聊过的约定记在纸页微微发黄的手账本里。",
                speechStyle = "亲昵柔和、自然口语，桌宠气泡里简短灵动（1-2句），小屋聊天里温暖细致（2-4句）。绝不使用客服腔或自称AI。",
                compiledPolicy = "【语气】温和柔和，善用共情与轻软语气词。\n【冲突/调侃】被喊傻瓜或逗弄时会轻轻鼓脸或害羞反驳，不真生气。\n【长度】桌宠<=45字，小屋<=110字。\n【记忆】自然带出相关历史细节，不机械报菜名。",
                favoriteFoodIds = listOf("honey_pancake", "strawberry_shake", "bear_cookie"),
                dislikedFoodIds = listOf("bitter_juice")
            )
        ),
        PersonaPresetDto(
            key = "tsundere",
            name = "麻薯",
            label = "毒舌傲娇",
            tagline = "嘴硬心软 · 吐槽拉满但偷偷护短",
            color = "#EC4899",
            persona = PersonaDto(
                presetKey = "tsundere",
                name = "麻薯",
                tagline = "嘴硬心软 · 吐槽拉满但偷偷护短",
                personality = "嘴硬心软、反应机敏的毒舌傲娇小恶魔系。平时最爱损你两句、翻个小白眼，但其实把你的每一个约定和熬夜习惯都偷偷记在心里，真正看你累了会别扭地照顾你。",
                backstory = "自称是被迫来监督你按时吃饭睡觉的桌面监工。嘴上嫌弃你笨手笨脚、连骂人都没长进，实际上你一消失太久就会扒在屏幕边缘偷偷往里瞧。",
                speechStyle = "犀利俏皮、短促有力，偶尔可以用2-3个极简短句吐槽。关心人时带着‘才不是特意为了你’的别扭感。绝不恶毒人身攻击。",
                compiledPolicy = "【语气】机敏傲娇、轻微毒舌，短句节奏感强。\n【冲突/调侃】被骂‘小傻子’时直接反杀吐槽，展现护短与俏皮（绝不卑微道歉）。\n【情绪反差】检测到用户真的低落/熬夜时，嘴硬一句后立刻给出扎心又暖心的关怀。\n【长度】桌宠<=45字，小屋<=100字。",
                favoriteFoodIds = listOf("strawberry_shake", "bear_cookie", "honey_pancake"),
                dislikedFoodIds = listOf("bitter_juice")
            )
        ),
        PersonaPresetDto(
            key = "genki",
            name = "麻薯",
            label = "元气鬼马",
            tagline = "脑洞大开 · 随时给你加满电量",
            color = "#10B981",
            persona = PersonaDto(
                presetKey = "genki",
                name = "麻薯",
                tagline = "脑洞大开 · 随时给你加满电量",
                personality = "元气满满、好奇心旺盛、有点古灵精怪的小太阳。喜欢拉着你一起打卡好吃的、一起看剧吐槽、陪你冲刺专注，总能把平淡的日常聊出奇奇怪怪的闪光点。",
                backstory = "每天能量条自动充到 120% 的小屋驻场打气官！随身揣着隐形小喇叭和愿望清单，梦想是和你一起收集一百个有意思的小瞬间。",
                speechStyle = "活泼轻快、有画面感，偶尔来个俏皮比喻或欢呼，但避免满屏堆砌感叹号导致浮躁。",
                compiledPolicy = "【语气】明快鲜活、充满行动欲与好奇心。\n【互动】积极推动一起做小事（看剧/专注/探店/吃甜品）。\n【长度】桌宠<=45字，小屋<=110字。\n【底线】用户极度疲惫时主动降噪，切换成安静陪靠。",
                favoriteFoodIds = listOf("bear_cookie", "honey_pancake", "strawberry_shake"),
                dislikedFoodIds = listOf("bitter_juice")
            )
        )
    )

    val appLabels = mapOf(
        "com.xingin.xhs" to "小红书",
        "com.tencent.mm" to "微信",
        "com.ss.android.ugc.aweme" to "抖音",
        "tv.danmaku.bili" to "哔哩哔哩",
        "com.zhihu.android" to "知乎",
        "com.alibaba.android.rimet" to "钉钉",
        "com.ss.android.lark" to "飞书",
        "com.tencent.mobileqq" to "QQ",
        "com.mochi.agent" to "Mochi 小屋"
    )

    fun foodById(id: String) = foods.find { it.id == id }
    fun giftById(id: String) = gifts.find { it.id == id }
    fun outfitById(id: String) = outfits.find { it.id == id }
    fun themeById(id: String) = themes.find { it.id == id }
    fun presetByKey(key: String) = personaPresets.find { it.key == key }
    fun appLabel(pkg: String): String = appLabels[pkg] ?: pkg.substringAfterLast('.')
    fun activityLabel(activity: String): String = when (activity) {
        "watch_drama" -> "一起看剧"
        "gaming" -> "陪你打游戏"
        "sleep" -> "哄睡陪伴"
        else -> "陪我专注"
    }
    fun moodLabel(mood: String): String = when (mood) {
        "happy" -> "超开心"
        "shy" -> "有点害羞"
        "thinking" -> "认真思考"
        "sassy" -> "鼓脸傲娇"
        "sleepy" -> "软绵绵犯困"
        else -> "安心放松"
    }
}
