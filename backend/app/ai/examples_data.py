from __future__ import annotations

from typing import Any


def _intent(
    style: str = "slowed_reverb",
    intensity: float = 0.6,
    vocals: str = "keep",
    bass: str = "keep",
    reverb_feel: str = "headphone_light",
    ambience: list[dict[str, str]] | None = None,
    spatial_8d: bool = False,
    spatial_mode: str | None = None,
    explicit_tempo_ratio: float | None = None,
    muffle: str | None = None,
    delay_feel: str | None = None,
    wobble: str | None = None,
    warmth_drive: str | None = None,
    stereo_feel: str | None = None,
) -> dict[str, Any]:
    return {
        "style": style,
        "intensity": intensity,
        "vocals": vocals,
        "bass": bass,
        "reverb_feel": reverb_feel,
        "ambience": ambience or [],
        "spatial_8d": spatial_8d,
        "spatial_mode": spatial_mode,
        "explicit_tempo_ratio": explicit_tempo_ratio,
        "muffle": muffle,
        "delay_feel": delay_feel,
        "wobble": wobble,
        "warmth_drive": warmth_drive,
        "stereo_feel": stereo_feel,
    }


SEED_PROMPT_EXAMPLES: list[dict[str, Any]] = [
    # --- 26 English examples ---
    {
        "prompt_text": "classic slowed and reverb late night drive",
        "language": "en",
        "intent": _intent("slowed_reverb", 0.65, reverb_feel="headphone_light"),
    },
    {
        "prompt_text": "deeply slowed dreamy cathedral reverb with softer vocals",
        "language": "en",
        "intent": _intent("slowed_reverb", 0.85, vocals="softer", reverb_feel="cathedral"),
    },
    {
        "prompt_text": "gentle slowed down vibe with light rain and subtle reverb",
        "language": "en",
        "intent": _intent(
            "slowed_reverb",
            0.45,
            reverb_feel="headphone_light",
            ambience=[{"name": "light_rain", "level": "subtle"}],
        ),
    },
    {
        "prompt_text": "slowed reverb at 0.84x speed with heavy thunder rain",
        "language": "en",
        "intent": _intent(
            "slowed_reverb",
            0.7,
            reverb_feel="room",
            ambience=[{"name": "rain_thunder", "level": "present"}],
            explicit_tempo_ratio=0.84,
        ),
    },
    {
        "prompt_text": "warm lofi study beats with vinyl crackle and softer vocals",
        "language": "en",
        "intent": _intent(
            "lofi",
            0.65,
            vocals="softer",
            reverb_feel="room",
            ambience=[{"name": "vinyl_crackle", "level": "medium"}],
        ),
    },
    {
        "prompt_text": "cozy coffee shop lofi chill with cafe ambience",
        "language": "en",
        "intent": _intent(
            "lofi",
            0.6,
            vocals="softer",
            reverb_feel="room",
            ambience=[{"name": "cafe_ambience", "level": "medium"}],
        ),
    },
    {
        "prompt_text": "dusty tape lofi instrumental with zero vocals and vinyl crackle",
        "language": "en",
        "intent": _intent(
            "lofi",
            0.75,
            vocals="remove",
            reverb_feel="room",
            ambience=[{"name": "vinyl_crackle", "level": "present"}],
        ),
    },
    {
        "prompt_text": "rainy night lofi study session, light rain and low bass",
        "language": "en",
        "intent": _intent(
            "lofi",
            0.6,
            bass="less",
            reverb_feel="room",
            ambience=[{"name": "light_rain", "level": "medium"}],
        ),
    },
    {
        "prompt_text": "pure instrumental karaoke version, remove all vocals",
        "language": "en",
        "intent": _intent("instrumental", 0.5, vocals="remove", reverb_feel="headphone_light"),
    },
    {
        "prompt_text": "clean dry instrumental backing track with punchier bass",
        "language": "en",
        "intent": _intent("instrumental", 0.5, vocals="remove", bass="more", reverb_feel="none"),
    },
    {
        "prompt_text": "instrumental hall ambience with soft rain in background",
        "language": "en",
        "intent": _intent(
            "instrumental",
            0.6,
            vocals="remove",
            reverb_feel="hall",
            ambience=[{"name": "light_rain", "level": "subtle"}],
        ),
    },
    {
        "prompt_text": "upbeat speed up gym workout edit with more bass",
        "language": "en",
        "intent": _intent("speed_up", 0.7, bass="more", reverb_feel="none"),
    },
    {
        "prompt_text": "slightly faster energetic pop edit at 1.12x speed",
        "language": "en",
        "intent": _intent(
            "speed_up", 0.5, reverb_feel="none", explicit_tempo_ratio=1.12
        ),
    },
    {
        "prompt_text": "fast cardio sped up mix with crisp clearer vocals",
        "language": "en",
        "intent": _intent("speed_up", 0.8, vocals="clearer", reverb_feel="none"),
    },
    {
        "prompt_text": "high energy anime nightcore remix with tight reverb",
        "language": "en",
        "intent": _intent("nightcore", 0.7, reverb_feel="headphone_light"),
    },
    {
        "prompt_text": "super fast nightcore rave edit at 1.25x with punchy bass",
        "language": "en",
        "intent": _intent(
            "nightcore", 0.85, bass="more", reverb_feel="headphone_light", explicit_tempo_ratio=1.25
        ),
    },
    {
        "prompt_text": "8d surround headphone experience circling smoothly in a room",
        "language": "en",
        "intent": _intent("spatial_8d", 0.65, reverb_feel="room", spatial_8d=True),
    },
    {
        "prompt_text": "3d 8d audio slowed down with hall reverb and night crickets",
        "language": "en",
        "intent": _intent(
            "slowed_reverb",
            0.65,
            reverb_feel="hall",
            ambience=[{"name": "night_crickets", "level": "subtle"}],
            spatial_8d=True,
        ),
    },
    {
        "prompt_text": "immersive 8d surround with clearer vocals and subtle rain",
        "language": "en",
        "intent": _intent(
            "spatial_8d",
            0.6,
            vocals="clearer",
            reverb_feel="room",
            ambience=[{"name": "light_rain", "level": "subtle"}],
            spatial_8d=True,
        ),
    },
    {
        "prompt_text": "peaceful ambient chill meditation with night crickets and distant thunder",
        "language": "en",
        "intent": _intent(
            "ambient_chill",
            0.55,
            vocals="softer",
            reverb_feel="hall",
            ambience=[
                {"name": "night_crickets", "level": "medium"},
                {"name": "rain_thunder", "level": "subtle"},
            ],
        ),
    },
    {
        "prompt_text": "late night city traffic ambient chill with soft headphone reverb",
        "language": "en",
        "intent": _intent(
            "ambient_chill",
            0.5,
            vocals="softer",
            reverb_feel="headphone_light",
            ambience=[{"name": "city_traffic", "level": "medium"}],
        ),
    },
    {
        "prompt_text": "keep original tempo, just add clean headphone reverb and clearer vocals",
        "language": "en",
        "intent": _intent(
            "custom",
            0.45,
            vocals="clearer",
            reverb_feel="headphone_light",
            explicit_tempo_ratio=1.0,
        ),
    },
    {
        "prompt_text": "custom dry mix with heavy sub bass boost and no reverb",
        "language": "en",
        "intent": _intent(
            "custom", 0.6, bass="more", reverb_feel="none", explicit_tempo_ratio=1.0
        ),
    },
    {
        "prompt_text": "grand cathedral echo without changing speed, softer voice",
        "language": "en",
        "intent": _intent(
            "custom",
            0.7,
            vocals="softer",
            reverb_feel="cathedral",
            explicit_tempo_ratio=1.0,
        ),
    },
    {
        "prompt_text": "midnight rainstorm slowed vibe with heavy bass and 8d pan",
        "language": "en",
        "intent": _intent(
            "slowed_reverb",
            0.75,
            bass="more",
            reverb_feel="hall",
            ambience=[{"name": "rain_thunder", "level": "medium"}],
            spatial_8d=True,
        ),
    },
    {
        "prompt_text": "subtle cafe background with gentle slowdown and less bass",
        "language": "en",
        "intent": _intent(
            "ambient_chill",
            0.45,
            bass="less",
            reverb_feel="headphone_light",
            ambience=[{"name": "cafe_ambience", "level": "subtle"}],
        ),
    },
    # --- 26 Hinglish / Hindi-Romanized examples ---
    {
        "prompt_text": "raat ka drive vibe, halka slowed aur headphone reverb",
        "language": "hinglish",
        "intent": _intent("slowed_reverb", 0.55, reverb_feel="headphone_light"),
    },
    {
        "prompt_text": "bohot dheema aur dreamy reverb, awaz thodi kam rakhna",
        "language": "hinglish",
        "intent": _intent("slowed_reverb", 0.85, vocals="softer", reverb_feel="hall"),
    },
    {
        "prompt_text": "sad romantic slowed reverb with halka baarish aur deep echo",
        "language": "hinglish",
        "intent": _intent(
            "slowed_reverb",
            0.7,
            reverb_feel="cathedral",
            ambience=[{"name": "light_rain", "level": "subtle"}],
        ),
    },
    {
        "prompt_text": (
            "punjabi dhol track ko thoda slow karo par bass tight rakho, zyada reverb nahi"
        ),
        "language": "hinglish",
        "intent": _intent("slowed_reverb", 0.45, bass="keep", reverb_feel="headphone_light"),
    },
    {
        "prompt_text": "padhai ke liye lofi chill vibe, purana vinyl crackle aur soft vocals",
        "language": "hinglish",
        "intent": _intent(
            "lofi",
            0.65,
            vocals="softer",
            reverb_feel="room",
            ambience=[{"name": "vinyl_crackle", "level": "medium"}],
        ),
    },
    {
        "prompt_text": "monsoon baarish aur garaj ke saath lofi study mix",
        "language": "hinglish",
        "intent": _intent(
            "lofi",
            0.65,
            vocals="softer",
            reverb_feel="room",
            ambience=[{"name": "rain_thunder", "level": "medium"}],
        ),
    },
    {
        "prompt_text": "subah ki chai aur cafe noise ke saath warm lofi",
        "language": "hinglish",
        "intent": _intent(
            "lofi",
            0.55,
            reverb_feel="room",
            ambience=[{"name": "cafe_ambience", "level": "medium"}],
        ),
    },
    {
        "prompt_text": "sirf music chahiye, vocals bilkul hata do karaoke jaisa",
        "language": "hinglish",
        "intent": _intent("instrumental", 0.5, vocals="remove", reverb_feel="headphone_light"),
    },
    {
        "prompt_text": "bina awaz ka clean beat chahiye, bass thoda badha do aur no reverb",
        "language": "hinglish",
        "intent": _intent("instrumental", 0.5, vocals="remove", bass="more", reverb_feel="none"),
    },
    {
        "prompt_text": "gaane ki awaz mute karke sirf background dhun aur light rain do",
        "language": "hinglish",
        "intent": _intent(
            "instrumental",
            0.55,
            vocals="remove",
            reverb_feel="room",
            ambience=[{"name": "light_rain", "level": "subtle"}],
        ),
    },
    {
        "prompt_text": "gym ke liye tez speed up remix, bhari punchy bass ke saath",
        "language": "hinglish",
        "intent": _intent("speed_up", 0.75, bass="more", reverb_feel="none"),
    },
    {
        "prompt_text": "gaana thoda fast karo party mood ke liye, dry aur clean",
        "language": "hinglish",
        "intent": _intent("speed_up", 0.6, reverb_feel="none"),
    },
    {
        "prompt_text": "tez 1.15x speed up with saaf vocals aur tight bass",
        "language": "hinglish",
        "intent": _intent(
            "speed_up", 0.65, vocals="clearer", reverb_feel="none", explicit_tempo_ratio=1.15
        ),
    },
    {
        "prompt_text": "super tez nightcore anime style remix, full energy",
        "language": "hinglish",
        "intent": _intent("nightcore", 0.75, reverb_feel="headphone_light"),
    },
    {
        "prompt_text": "full fast nightcore 1.24x speed aur heavy bass punch",
        "language": "hinglish",
        "intent": _intent(
            "nightcore", 0.85, bass="more", reverb_feel="headphone_light", explicit_tempo_ratio=1.24
        ),
    },
    {
        "prompt_text": "earphones mein 8d ghoomta hua surround sound feel",
        "language": "hinglish",
        "intent": _intent("spatial_8d", 0.65, reverb_feel="room", spatial_8d=True),
    },
    {
        "prompt_text": "8d audio with slowed vibe, hall echo aur raat ke jhingur",
        "language": "hinglish",
        "intent": _intent(
            "slowed_reverb",
            0.65,
            reverb_feel="hall",
            ambience=[{"name": "night_crickets", "level": "subtle"}],
            spatial_8d=True,
        ),
    },
    {
        "prompt_text": "headphone 3d surround mix, vocals crystal clear rakhna",
        "language": "hinglish",
        "intent": _intent(
            "spatial_8d", 0.6, vocals="clearer", reverb_feel="room", spatial_8d=True
        ),
    },
    {
        "prompt_text": "shaant raat aur jhingur ki awaz ke saath ambient chill",
        "language": "hinglish",
        "intent": _intent(
            "ambient_chill",
            0.55,
            vocals="softer",
            reverb_feel="headphone_light",
            ambience=[{"name": "night_crickets", "level": "present"}],
        ),
    },
    {
        "prompt_text": "shehar ki raat traffic noise aur halka reverb sukoon ke liye",
        "language": "hinglish",
        "intent": _intent(
            "ambient_chill",
            0.5,
            vocals="softer",
            reverb_feel="headphone_light",
            ambience=[{"name": "city_traffic", "level": "medium"}],
        ),
    },
    {
        "prompt_text": "speed wahi rakho bas halka headphone reverb aur saaf awaz",
        "language": "hinglish",
        "intent": _intent(
            "custom",
            0.4,
            vocals="clearer",
            reverb_feel="headphone_light",
            explicit_tempo_ratio=1.0,
        ),
    },
    {
        "prompt_text": "bass kam karo aur bilkul dry rakho bina reverb ke",
        "language": "hinglish",
        "intent": _intent(
            "custom", 0.5, bass="less", reverb_feel="none", explicit_tempo_ratio=1.0
        ),
    },
    {
        "prompt_text": "0.86x pe slow karo aur tez baarish bijli ke saath sad feel",
        "language": "hinglish",
        "intent": _intent(
            "slowed_reverb",
            0.7,
            reverb_feel="hall",
            ambience=[{"name": "rain_thunder", "level": "present"}],
            explicit_tempo_ratio=0.86,
        ),
    },
    {
        "prompt_text": "thoda sa slow 0.90x, lofi tape warmth aur vinyl crackle",
        "language": "hinglish",
        "intent": _intent(
            "lofi",
            0.5,
            reverb_feel="room",
            ambience=[{"name": "vinyl_crackle", "level": "subtle"}],
            explicit_tempo_ratio=0.90,
        ),
    },
    {
        "prompt_text": "mandir ya cathedral jaisa bada echo, gaana original speed pe",
        "language": "hinglish",
        "intent": _intent(
            "custom", 0.75, reverb_feel="cathedral", explicit_tempo_ratio=1.0
        ),
    },
    {
        "prompt_text": (
            "night study vibe, light rain plus distant thunder, "
            "subtle headphone reverb, softer vocals"
        ),
        "language": "hinglish",
        "intent": _intent(
            "lofi",
            0.6,
            vocals="softer",
            reverb_feel="headphone_light",
            ambience=[
                {"name": "light_rain", "level": "medium"},
                {"name": "rain_thunder", "level": "subtle"},
            ],
        ),
    },
    # --- 14 additional English examples (v1.1c studio styles & spatial modes) ---
    {
        "prompt_text": "sounds like a party next door playing from another room",
        "language": "en",
        "intent": _intent("another_room", 0.7, reverb_feel="room"),
    },
    {
        "prompt_text": "muffled behind the wall in the other room with heavy bass",
        "language": "en",
        "intent": _intent("another_room", 0.75, bass="more", reverb_feel="room"),
    },
    {
        "prompt_text": "underwater submerged muffled vibe with dreamy chorus",
        "language": "en",
        "intent": _intent("underwater", 0.7, reverb_feel="hall"),
    },
    {
        "prompt_text": "deep water submerged slow dreamy audio",
        "language": "en",
        "intent": _intent("underwater", 0.65, reverb_feel="hall"),
    },
    {
        "prompt_text": "old radio vintage telephone speaker effect",
        "language": "en",
        "intent": _intent("old_radio", 0.7, reverb_feel="none"),
    },
    {
        "prompt_text": "retro AM radio broadcast lo-fi mono sound",
        "language": "en",
        "intent": _intent("old_radio", 0.65, reverb_feel="none"),
    },
    {
        "prompt_text": "late night car drive on the highway with light rain",
        "language": "en",
        "intent": _intent(
            "late_night_drive",
            0.7,
            reverb_feel="hall",
            ambience=[{"name": "light_rain", "level": "subtle"}],
            spatial_mode="stereo_wide",
        ),
    },
    {
        "prompt_text": "midnight drive wide stereo slowed vibe",
        "language": "en",
        "intent": _intent("late_night_drive", 0.65, reverb_feel="hall", spatial_mode="stereo_wide"),
    },
    {
        "prompt_text": "sad heartbreak daycore deep slow and emotional echo",
        "language": "en",
        "intent": _intent("sad_heartbreak", 0.75, reverb_feel="cathedral"),
    },
    {
        "prompt_text": "breakup crying slow emotional cathedral reverb",
        "language": "en",
        "intent": _intent("sad_heartbreak", 0.8, reverb_feel="cathedral"),
    },
    {
        "prompt_text": "gym workout heavy bass boost for car speakers",
        "language": "en",
        "intent": _intent("gym_bass", 0.8, bass="more", reverb_feel="none"),
    },
    {
        "prompt_text": "subwoofer punchy workout bass energy boost",
        "language": "en",
        "intent": _intent("gym_bass", 0.75, bass="more", reverb_feel="none"),
    },
    {
        "prompt_text": "acoustic vocal focus clear singing voice over soft instruments",
        "language": "en",
        "intent": _intent("vocal_focus", 0.65, vocals="clearer", reverb_feel="headphone_light"),
    },
    {
        "prompt_text": "gentle 4d calm sway surround with wide headphone stage",
        "language": "en",
        "intent": _intent("spatial_8d", 0.6, reverb_feel="room", spatial_mode="4d"),
    },
    # --- 14 additional Hinglish examples (v1.1c studio styles & spatial modes) ---
    {
        "prompt_text": "aise lage gaana doosre kamre se aa raha ho party next door",
        "language": "hinglish",
        "intent": _intent("another_room", 0.7, reverb_feel="room"),
    },
    {
        "prompt_text": "doosre kamre wala muffled bass heavy feel de do",
        "language": "hinglish",
        "intent": _intent("another_room", 0.75, bass="more", reverb_feel="room"),
    },
    {
        "prompt_text": "paani ke andar wala underwater muffled feel chahiye",
        "language": "hinglish",
        "intent": _intent("underwater", 0.7, reverb_feel="hall"),
    },
    {
        "prompt_text": "deep water paani ke andar dooba hua dreamy sound",
        "language": "hinglish",
        "intent": _intent("underwater", 0.65, reverb_feel="hall"),
    },
    {
        "prompt_text": "purana vintage radio effect jaisa purane zamane ka",
        "language": "hinglish",
        "intent": _intent("old_radio", 0.7, reverb_feel="none"),
    },
    {
        "prompt_text": "telephone speaker aur purana radio mono tone",
        "language": "hinglish",
        "intent": _intent("old_radio", 0.65, reverb_feel="none"),
    },
    {
        "prompt_text": "raat ko car drive highway pe halka baarish ke saath",
        "language": "hinglish",
        "intent": _intent(
            "late_night_drive",
            0.7,
            reverb_feel="hall",
            ambience=[{"name": "light_rain", "level": "subtle"}],
            spatial_mode="stereo_wide",
        ),
    },
    {
        "prompt_text": "long drive raat ke liye wide stereo slowed mix",
        "language": "hinglish",
        "intent": _intent("late_night_drive", 0.65, reverb_feel="hall", spatial_mode="stereo_wide"),
    },
    {
        "prompt_text": "dil toot gaya sad heartbreak deep slow echo",
        "language": "hinglish",
        "intent": _intent("sad_heartbreak", 0.8, reverb_feel="cathedral"),
    },
    {
        "prompt_text": "breakup wala emotional daycore slow cathedral reverb",
        "language": "hinglish",
        "intent": _intent("sad_heartbreak", 0.75, reverb_feel="cathedral"),
    },
    {
        "prompt_text": "gym workout ke liye bhari car bass aur subwoofer punch",
        "language": "hinglish",
        "intent": _intent("gym_bass", 0.8, bass="more", reverb_feel="none"),
    },
    {
        "prompt_text": "car speakers ke liye tez gym bass boost",
        "language": "hinglish",
        "intent": _intent("gym_bass", 0.75, bass="more", reverb_feel="none"),
    },
    {
        "prompt_text": "sirf awaz clear rakho vocal focus acoustic feel",
        "language": "hinglish",
        "intent": _intent("vocal_focus", 0.65, vocals="clearer", reverb_feel="headphone_light"),
    },
    {
        "prompt_text": "wide stereo headphone stage ya 4d gentle sway bina zyada ghoome",
        "language": "hinglish",
        "intent": _intent("spatial_8d", 0.6, reverb_feel="room", spatial_mode="4d"),
    },
    # --- 8 Composable Hybrid custom examples (v1.1d) ---
    {
        "prompt_text": "slowed underwater with 8d surround and heavy bass",
        "language": "en",
        "intent": _intent(
            "custom",
            0.75,
            bass="more",
            reverb_feel="hall",
            spatial_8d=True,
            spatial_mode="8d",
            explicit_tempo_ratio=0.86,
            muffle="deep",
            wobble="dreamy",
        ),
    },
    {
        "prompt_text": "fast vintage radio with 1/8 echo and gritty warmth",
        "language": "en",
        "intent": _intent(
            "custom",
            0.7,
            reverb_feel="none",
            explicit_tempo_ratio=1.14,
            muffle="radio",
            delay_feel="eighth",
            warmth_drive="gritty",
            stereo_feel="mono",
        ),
    },
    {
        "prompt_text": "dreamy chorus vocal boost with light rain and wide stage",
        "language": "en",
        "intent": _intent(
            "custom",
            0.65,
            vocals="clearer",
            reverb_feel="headphone_light",
            ambience=[{"name": "light_rain", "level": "subtle"}],
            spatial_mode="stereo_wide",
            wobble="dreamy",
            stereo_feel="wide",
        ),
    },
    {
        "prompt_text": "slapback echo with warm tape saturation and narrow stereo",
        "language": "en",
        "intent": _intent(
            "custom",
            0.6,
            reverb_feel="room",
            delay_feel="slapback",
            warmth_drive="warm",
            stereo_feel="narrow",
        ),
    },
    {
        "prompt_text": "dheema 0.85x paani ke andar wala feel 8d ghoomta hua aur bhari bass",
        "language": "hinglish",
        "intent": _intent(
            "custom",
            0.75,
            bass="more",
            reverb_feel="hall",
            spatial_8d=True,
            spatial_mode="8d",
            explicit_tempo_ratio=0.85,
            muffle="deep",
            wobble="dreamy",
        ),
    },
    {
        "prompt_text": "tez speed pe purana radio tone aur 1/8 echo laga de",
        "language": "hinglish",
        "intent": _intent(
            "custom",
            0.7,
            reverb_feel="none",
            explicit_tempo_ratio=1.15,
            muffle="radio",
            delay_feel="eighth",
            warmth_drive="gritty",
            stereo_feel="mono",
        ),
    },
    {
        "prompt_text": "saaf awaz ke saath dreamy chorus wobble aur halka baarish wide stereo mein",
        "language": "hinglish",
        "intent": _intent(
            "custom",
            0.65,
            vocals="clearer",
            reverb_feel="headphone_light",
            ambience=[{"name": "light_rain", "level": "subtle"}],
            spatial_mode="stereo_wide",
            wobble="dreamy",
            stereo_feel="wide",
        ),
    },
    {
        "prompt_text": "dotted 1/8 echo ke saath warm tape drive aur narrow kamre jaisa feel",
        "language": "hinglish",
        "intent": _intent(
            "custom",
            0.6,
            reverb_feel="room",
            muffle="medium",
            delay_feel="dotted_eighth",
            warmth_drive="warm",
            stereo_feel="narrow",
        ),
    },
    # --- 6 v1.2a YouTube-popular presets (phonk_drift & club_dj) ---
    {
        "prompt_text": "phonk drift heavy bass car edit",
        "language": "en",
        "intent": _intent("phonk_drift", 0.75, bass="more", reverb_feel="room"),
    },
    {
        "prompt_text": "aggressive dark drift bass with gritty saturation",
        "language": "en",
        "intent": _intent("phonk_drift", 0.8, bass="more", reverb_feel="room"),
    },
    {
        "prompt_text": "phonk drift style bhari bass aur dark car feel",
        "language": "hinglish",
        "intent": _intent("phonk_drift", 0.75, bass="more", reverb_feel="room"),
    },
    {
        "prompt_text": "club dj edit with intro sweep and beat pump",
        "language": "en",
        "intent": _intent("club_dj", 0.7, reverb_feel="room"),
    },
    {
        "prompt_text": "dancefloor dj intro filter sweep and sidechain bounce",
        "language": "en",
        "intent": _intent("club_dj", 0.75, reverb_feel="room"),
    },
    {
        "prompt_text": "party dj intro sweep aur bounce wala club edit",
        "language": "hinglish",
        "intent": _intent("club_dj", 0.7, reverb_feel="room"),
    },
]
