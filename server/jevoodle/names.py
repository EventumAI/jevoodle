"""Player names: a cute one for everybody, and the fixed checks a typed name must pass before Jev reads it."""

import re
import unicodedata

# Everyone starts with one of these, picked by their player ID. Every pair was checked on December 13, 2026
# Changing either list renames every player who kept theirs.
FEELINGS = """Artful Beaming Blissful Bold Bouncy Brave Breezy Bright Bubbly Calm Carefree
Charming Cheerful Cheery Chipper Chirpy Classy Clever Colorful Comfy Cosmic Cozy Crafty Crayon Curious Dapper Daring
Dashing Dazzling Doodling Dotted Dreamy Eager Earnest Electric Elegant Epic Fabled Fancy Fearless Festive Fizzy Floating
Fluffy Friendly Frosty Funky Gallant Gentle Giddy Giggly Gleeful Glittery Glowing Golden Goofy Graceful Grinning Groovy
Happy Hopeful Humming Inventive Jaunty Jazzy Jolly Jovial Joyful Juggling Jumpy Kind Lively Lucky Lunar Magic Marbled
Marvelous Mellow Merry Mighty Minty Misty Moonlit Musical Mystic Neon Nifty Nimble Noble Painted Pastel Patient
Peppy Poetic Polite Prancing Proud Quick Quiet Quirky Radiant Rainbow Regal Roaming Rosy Royal
Scribbly Shimmery Shiny Silly Singing Skipping Sleepy Smiling Smudgy Snazzy Snowy Solar Sparkly Speedy Spiffy
Splashy Spotted Springy Sprightly Squiggly Starry Stellar Striped Sunny Surfing Swift Swirly Tidy Toasty Tranquil Twinkly
Twirly Upbeat Velvet Vivid Wandering Whimsical Whistling Wiggly Windy Winking Wise Witty Wobbly Wondrous Zany Zesty
Zigzag Zippy Zooming""".split()
CREATURES = """Acorn Alpaca Axolotl Badger Bagel Bison Bluebird Bumblebee Bunny Butterfly Button Capybara Cardinal
Caribou Chameleon Cheetah Chickadee Chinchilla Chipmunk Comet Corgi Crane Cricket Cupcake Cygnet Dolphin Donut Dormouse Dove
Dragon Dragonfly Duckling Echidna Egret Falcon Fawn Ferret Finch Firefly Flamingo Fox Gazelle Gecko Giraffe
Goldfinch Griffin Hamster Hare Hedgehog Heron Hummingbird Ibex Iguana Jackalope Jellyfish Kangaroo Kestrel Kingfisher
Kitten Koala Koi Ladybug Lark Lemur Llama Lobster Lynx Macaw Magpie Mantis Marble Marmot Marshmallow Meadowlark
Meerkat Meteor Mongoose Moth Narwhal Newt Nightingale Ocelot Octopus Oriole Osprey Otter Owl Pancake
Panda Pangolin Parakeet Parrot Pebble Pelican Penguin Phoenix Platypus Pony Porcupine Pretzel Puffin Puma Pumpkin Puppy
Quail Quokka Rabbit Reindeer Robin Robot Salamander Sandpiper Seahorse Skylark Sparrow Sprout Squid Squirrel
Starling Stingray Stork Sunflower Swan Tapir Teacup Teapot Tiger Tortoise Toucan Tulip Turtle Unicorn Waffle Wallaby
Warbler Wizard Wombat Wren Yak Yeti Zebra""".split()
NAMES = [f"{a} {b}" for a in FEELINGS for b in CREATURES if len(a) + len(b) < 20]


def cute_name(player):
    """The same friendly name every time for one player ID hash."""
    return NAMES[int(player, 16) % len(NAMES)]


# Digits and letters of other alphabets that stand in for Latin ones in disguised words.
LEET = str.maketrans("013456789", "oieasgtbg")
LOOKALIKE = str.maketrans(
    "абвгеёзікмнопрстухьѕїјһԁԛѡяиαβγδεηικμνορστυχω",
    "a6bree3ikmhonpctyxbsijhdqwruabydenikuvopotuxw",
)
LINK = re.compile(
    r"\b(?:www\.|(?:t|wa)\.me\b|[\w-]+\.(?:com|net|org|io|ai|co|gg|tv|me|xyz|app|dev|ly|link|shop|site|online|info|biz|ru|cn|uk|de|top|club|live)\b)",
    re.I,
)


def _letters(word):
    return word.translate(LOOKALIKE) if re.search("[a-z]", word) else word


def _words(name, split):
    """Lower-case words without accents. `split` also separates MixedCase and trailing numbers."""
    text = unicodedata.normalize("NFD", unicodedata.normalize("NFKC", name))
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    if split:
        text = re.sub(r"^[xX]{2,}(?=[a-zA-Z])|(?<=[a-zA-Z])[xX]{2,}$", " ", text)
        text = re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", text)
        text = re.sub(r"(?<=[^\W\d_])(?=\d+(?:[\s\-_.']|$))", " ", text)
    out, run = [], ""
    for word in re.split(r"[\s\-_.']+", text.casefold()) + [""]:
        word = _letters(word)
        if re.search("[a-z]", word):
            word = word.translate(LEET)
        word = re.sub(r"(.)\1{2,}", r"\1\1", word)
        if len(word) == 1:  # Letters typed one at a time read as one word.
            run += word
            continue
        out += [w for w in (run, word) if w]
        run = ""
    return out


def plain(name):
    """How a person would read it: no accents, look-alike letters, number spelling or s-p-a-c-i-n-g."""
    return " ".join(_words(name, True))


class Blocklist:
    """Words, phrases and prank names that no player name may contain, however they are spelled."""

    def __init__(self, data):
        self.words, self.fine = set(data["words"]), set(data["fine"])
        self.jokes = set(data["jokes"])
        self.phrases = [f" {p} " for p in data["phrases"]]
        self.anywhere = re.compile("|".join(map(re.escape, data["anywhere"])))

    def _bad(self, word, stretched, inside=True):
        if word in self.fine:
            return False
        if word in self.words or word in self.jokes:
            return True
        # "shhhit": once a letter is tripled, read every doubled letter as one. "Bonner" has no triple.
        single = re.sub(r"(.)\1+", r"\1", word)
        if stretched and len(single) > 3 and single in self.words:
            return True
        return inside and bool(self.anywhere.search(single if stretched else word))

    def stops(self, name):
        """Why the list stops this name: "contact", "naughty", or None when only Jev can tell."""
        if LINK.search(name) or sum(c.isdigit() for c in name) >= 7:
            return "contact"
        stretched = bool(re.search(r"(\w)\1\1", name.casefold()))
        split, whole = _words(name, True), _words(name, False)
        # MilfordLee was read as Milford and Lee, so nothing is looked for across the join.
        mixed = len(split) > len(whole) and min(map(len, split)) > 2
        for words, inside in ((split, True), (whole, not mixed)):
            if any(self._bad(word, stretched, inside) for word in words):
                return "naughty"
            text = f" {' '.join(words)} "
            if any(p in text for p in self.phrases):
                return "naughty"
            for i, joined in enumerate(words):
                short = len(joined) <= 2
                for word in words[i + 1 :]:
                    joined += word
                    short = short and len(word) <= 2
                    if joined in self.jokes or (short and len(joined) > 3 and joined in self.words):
                        return "naughty"
        return None
