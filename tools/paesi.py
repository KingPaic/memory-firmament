"""Paesi: dal nome scritto nelle fonti (inglese, tedesco, storico) al codice ISO, e dove sta sulla mappa.

  codice(testo)  -> 'IT', 'DE', ... oppure 'XX' (paese sconosciuto)
  CENTRO[codice] -> (latitudine, longitudine) approssimata del centro del paese

I nomi nelle 12 lingue li dà il browser (Intl.DisplayNames) dal codice.
"""
import re
import unicodedata

# lat, lon del centro (approssimato) di ogni paese
CENTRO = {
    'AF': (34, 66), 'AL': (41, 20), 'DZ': (28, 3), 'AD': (42.5, 1.5), 'AO': (-12, 18), 'AG': (17, -61.8),
    'AR': (-34, -64), 'AM': (40, 45), 'AU': (-25, 134), 'AT': (47.5, 14), 'AZ': (40.5, 47.5), 'BS': (24, -76),
    'BH': (26, 50.5), 'BD': (24, 90), 'BB': (13.2, -59.5), 'BY': (53.5, 28), 'BE': (50.5, 4.5), 'BZ': (17, -88.7),
    'BJ': (9.5, 2.3), 'BT': (27.5, 90.5), 'BO': (-17, -65), 'BA': (44, 18), 'BW': (-22, 24), 'BR': (-10, -52),
    'BN': (4.5, 114.7), 'BG': (42.7, 25.5), 'BF': (12.3, -1.6), 'BI': (-3.4, 29.9), 'KH': (12.5, 105), 'CM': (6, 12),
    'CA': (58, -100), 'CV': (16, -24), 'CF': (6.6, 20.9), 'TD': (15, 19), 'CL': (-33, -71), 'CN': (35, 103),
    'CO': (4, -73), 'KM': (-12, 44), 'CG': (-1, 15.8), 'CD': (-3, 23), 'CR': (10, -84), 'CI': (7.5, -5.5),
    'HR': (45.2, 15.5), 'CU': (21.5, -79.5), 'CY': (35, 33), 'CZ': (49.8, 15.5), 'DK': (56, 10), 'DJ': (11.8, 42.6),
    'DM': (15.4, -61.4), 'DO': (19, -70.7), 'TL': (-8.8, 125.7), 'EC': (-1.5, -78), 'EG': (27, 30), 'SV': (13.8, -88.9),
    'GQ': (1.6, 10.3), 'ER': (15.2, 39.8), 'EE': (58.7, 25.5), 'SZ': (-26.5, 31.5), 'ET': (9, 39.5), 'FJ': (-17.7, 178),
    'FI': (64, 26), 'FR': (46.5, 2.5), 'GA': (-0.8, 11.6), 'GM': (13.4, -15.4), 'GE': (42.3, 43.5), 'DE': (51, 10.5),
    'GH': (7.9, -1), 'GR': (39.5, 22), 'GD': (12.1, -61.7), 'GT': (15.5, -90.3), 'GN': (10.4, -10.9), 'GW': (12, -15),
    'GY': (5, -59), 'HT': (19, -72.5), 'HN': (15, -86.5), 'HU': (47.2, 19.5), 'IS': (65, -18.5), 'IN': (22, 79),
    'ID': (-2.5, 118), 'IR': (32.5, 54), 'IQ': (33, 43.7), 'IE': (53.2, -8), 'IL': (31.4, 35), 'IT': (42.8, 12.5),
    'JM': (18.1, -77.3), 'JP': (37, 138), 'JO': (31.2, 36.5), 'KZ': (48, 67), 'KE': (0.5, 38), 'KI': (1.9, -157.4),
    'KP': (40.3, 127.4), 'KR': (36.4, 127.9), 'XK': (42.6, 20.9), 'KW': (29.3, 47.6), 'KG': (41.4, 74.6), 'LA': (18.5, 103),
    'LV': (56.9, 24.6), 'LB': (33.9, 35.9), 'LS': (-29.6, 28.2), 'LR': (6.4, -9.4), 'LY': (27, 17), 'LI': (47.15, 9.55),
    'LT': (55.3, 23.9), 'LU': (49.7, 6.1), 'MG': (-19, 46.7), 'MW': (-13.3, 34.3), 'MY': (3.8, 109.5), 'MV': (3.2, 73.2),
    'ML': (17.5, -4), 'MT': (35.9, 14.4), 'MH': (7.1, 171.2), 'MR': (20.3, -10.3), 'MU': (-20.3, 57.6), 'MX': (23.6, -102.5),
    'FM': (6.9, 158.2), 'MD': (47.2, 28.5), 'MC': (43.73, 7.42), 'MN': (46.9, 103.8), 'ME': (42.8, 19.3), 'MA': (31.8, -7.1),
    'MZ': (-18.7, 35.5), 'MM': (21.9, 95.9), 'NA': (-22.6, 17.1), 'NR': (-0.5, 166.9), 'NP': (28.4, 84.1), 'NL': (52.2, 5.5),
    'NZ': (-41.5, 172.5), 'NI': (12.9, -85.2), 'NE': (17.6, 8.1), 'NG': (9.1, 8.7), 'MK': (41.6, 21.7), 'NO': (61.5, 9),
    'OM': (21.5, 56), 'PK': (30.4, 69.3), 'PW': (7.5, 134.6), 'PS': (31.9, 35.2), 'PA': (8.5, -80.1), 'PG': (-6.3, 145.3),
    'PY': (-23.4, -58.4), 'PE': (-9.2, -75), 'PH': (12.9, 121.8), 'PL': (52, 19.4), 'PT': (39.6, -8), 'PR': (18.2, -66.5),
    'QA': (25.3, 51.2), 'RO': (45.9, 25), 'RU': (60, 90), 'RW': (-2, 29.9), 'KN': (17.3, -62.7), 'LC': (13.9, -61),
    'VC': (13.2, -61.2), 'WS': (-13.8, -172.1), 'SM': (43.94, 12.46), 'ST': (0.2, 6.6), 'SA': (24, 45), 'SN': (14.5, -14.5),
    'RS': (44, 20.9), 'SC': (-4.7, 55.5), 'SL': (8.5, -11.8), 'SG': (1.35, 103.8), 'SK': (48.7, 19.7), 'SI': (46.1, 14.9),
    'SB': (-9.6, 160.2), 'SO': (5.2, 46.2), 'ZA': (-30.6, 22.9), 'SS': (7.9, 30), 'ES': (40.2, -3.7), 'LK': (7.9, 80.8),
    'SD': (15.5, 30.2), 'SR': (4, -56), 'SE': (62, 15), 'CH': (46.8, 8.2), 'SY': (35, 38.5), 'TW': (23.7, 121),
    'TJ': (38.9, 71.3), 'TZ': (-6.4, 34.9), 'TH': (15.9, 101), 'TG': (8.6, 0.8), 'TO': (-21.2, -175.2), 'TT': (10.7, -61.2),
    'TN': (34, 9.5), 'TR': (39, 35.2), 'TM': (39, 59.6), 'TV': (-7.1, 177.6), 'UG': (1.4, 32.3), 'UA': (49, 31.5),
    'AE': (24, 54), 'GB': (54, -2.5), 'US': (39.5, -98.5), 'UY': (-32.5, -55.8), 'UZ': (41.4, 64.6), 'VU': (-15.4, 166.9),
    'VA': (41.9, 12.45), 'VE': (7, -66), 'VN': (14.1, 108.3), 'YE': (15.6, 48.5), 'ZM': (-13.1, 27.8), 'ZW': (-19, 29.2),
    'HK': (22.3, 114.2), 'MO': (22.2, 113.5), 'GL': (72, -40), 'FO': (62, -7), 'NC': (-21.3, 165.5), 'PF': (-17.7, -149.4),
    'GP': (16.2, -61.6), 'MQ': (14.6, -61), 'RE': (-21.1, 55.5), 'GF': (4, -53), 'CW': (12.2, -69), 'AW': (12.5, -70),
    'BM': (32.3, -64.8), 'GI': (36.1, -5.35), 'IM': (54.2, -4.5), 'JE': (49.2, -2.1), 'GG': (49.45, -2.6),
    'XX': (-48, -32),   # paese sconosciuto: un universo nell'Atlantico del Sud
}

# nomi delle fonti che non sono il nome inglese del paese
ALIAS = {
    'us': 'US', 'usa': 'US', 'united states of america': 'US', 'vereinigte staaten': 'US', 'overseas territories of us': 'US',
    'amerika': 'XX', 'europa': 'XX', 'juden': 'XX', 'arabische staaten, araber': 'XX', 'alter orient': 'XX', 'land unbekannt': 'XX',
    'uk': 'GB', 'great britain': 'GB', 'england': 'GB', 'scotland': 'GB', 'wales': 'GB', 'northern ireland': 'GB',
    'grossbritannien': 'GB', 'großbritannien': 'GB', 'united kingdom of great britain and ireland': 'GB',
    'deutschland': 'DE', 'deutschland (ddr)': 'DE', 'ddr': 'DE', 'deutsches reich': 'DE', 'holy roman empire': 'DE',
    'heiliges römisches reich': 'DE', 'east germany': 'DE', 'west germany': 'DE', 'prussia': 'DE', 'preußen': 'DE',
    'frankreich': 'FR', 'italien': 'IT', 'roman empire': 'IT', 'römisches reich': 'IT', 'papal states': 'VA', 'vatikanstadt': 'VA',
    'vatican city': 'VA', 'holy see': 'VA', 'spanien': 'ES', 'österreich': 'AT', 'austria-hungary': 'AT', 'österreich-ungarn': 'AT',
    'schweiz': 'CH', 'russland': 'RU', 'sowjetunion': 'RU', 'soviet union': 'RU', 'russian empire': 'RU', 'ussr': 'RU',
    'schweden': 'SE', 'polen': 'PL', 'polish–lithuanian commonwealth': 'PL', 'polish-lithuanian commonwealth': 'PL',
    'niederlande': 'NL', 'kanada': 'CA', 'australien': 'AU', 'japan': 'JP', 'belgien': 'BE', 'brasilien': 'BR', 'indien': 'IN',
    'ungarn': 'HU', 'tschechien': 'CZ', 'czech republic': 'CZ', 'czechia': 'CZ', 'tschechoslowakei': 'CZ', 'czechoslovakia': 'CZ',
    'dänemark': 'DK', 'irland': 'IE', 'norwegen': 'NO', 'argentinien': 'AR', 'neuseeland': 'NZ', 'mexiko': 'MX', 'finnland': 'FI',
    'rumänien': 'RO', 'griechenland': 'GR', 'griechenland (altertum)': 'GR', 'ancient greece': 'GR', 'türkei': 'TR', 'türkiye': 'TR',
    'osmanisches reich': 'TR', 'ottoman empire': 'TR', 'byzantinisches reich': 'TR', 'byzantine empire': 'TR',
    'estland': 'EE', 'südafrika': 'ZA', 'slowakei': 'SK', 'bulgarien': 'BG', 'lettland': 'LV', 'kroatien': 'HR', 'litauen': 'LT',
    'serbien': 'RS', 'yugoslavia': 'RS', 'jugoslawien': 'RS', 'föderative republik jugoslawien; jugoslawien': 'RS',
    'slowenien': 'SI', 'ägypten': 'EG', 'südkorea': 'KR', 'korean peninsula': 'KR', 'korea': 'KR', 'nordkorea': 'KP',
    'armenien': 'AM', 'island': 'IS', 'weißrussland': 'BY', 'kolumbien': 'CO', 'kuba': 'CU', 'georgien': 'GE', 'neuseeland ': 'NZ',
    'irak': 'IQ', 'syrien': 'SY', 'albanien': 'AL', 'luxemburg': 'LU', 'libanon': 'LB', 'indonesien': 'ID', 'aserbaidschan': 'AZ',
    'makedonien': 'MK', 'macedonia': 'MK', 'north macedonia': 'MK', 'nordmazedonien': 'MK', 'bosnien-herzegowina': 'BA',
    'bosnia and herzegovina': 'BA', 'marokko': 'MA', 'mongolei': 'MN', 'bolivien': 'BO', 'moldawien': 'MD', 'algerien': 'DZ',
    'tunesien': 'TN', 'zypern': 'CY', 'hongkong': 'HK', 'hong kong': 'HK', 'philippinen': 'PH', 'usbekistan': 'UZ',
    'palästinenser in geschichte und gegenwart': 'PS', 'palestine': 'PS', 'kasachstan': 'KZ', 'saudi-arabien': 'SA',
    'ivory coast': 'CI', "côte d'ivoire": 'CI', 'bangladesch': 'BD', 'dominikanische republik': 'DO', 'dominican republic': 'DO',
    'äthiopien': 'ET', 'jemen': 'YE', 'singapur': 'SG', 'birma': 'MM', 'burma': 'MM', 'the bahamas': 'BS', 'bahamas': 'BS',
    'kongo (demokratische republik)': 'CD', 'democratic republic of the congo': 'CD', 'kongo (republik)': 'CG', 'congo': 'CD',
    'republic of the congo': 'CG', 'kenia': 'KE', 'tadschikistan': 'TJ', 'kirgisien': 'KG', 'kurdistan': 'IQ', 'kamerun': 'CM',
    'jamaika': 'JM', 'simbabwe': 'ZW', 'east timor': 'TL', 'tansania': 'TZ', 'jordanien': 'JO', 'libyen': 'LY', 'surinam': 'SR',
    'trinidad und tobago': 'TT', 'kambodscha': 'KH', 'moçambique': 'MZ', 'madagaskar': 'MG', 'tibet': 'CN', 'taiwan': 'TW',
    'republic of china': 'TW', "people's republic of china": 'CN', 'vietnam': 'VN', 'viet nam': 'VN', 'iran': 'IR', 'persia': 'IR',
    'syria': 'SY', 'laos': 'LA', 'russia': 'RU', 'south korea': 'KR', 'north korea': 'KP', 'moldova': 'MD', 'brunei': 'BN',
    'cape verde': 'CV', 'central african republic': 'CF', 'saint lucia': 'LC', 'san marino': 'SM', 'equatorial guinea': 'GQ',
    'united arab emirates': 'AE', 'burkina faso': 'BF', 'sierra leone': 'SL', 'trinidad and tobago': 'TT', 'el salvador': 'SV',
    'costa rica': 'CR', 'south africa': 'ZA', 'sri lanka': 'LK', 'puerto rico': 'PR', 'saudi arabia': 'SA', 'new zealand': 'NZ',
    'united kingdom': 'GB', 'united states': 'US', 'luxembourg': 'LU', 'kosovo': 'XK', 'belarus': 'BY', 'bohemia': 'CZ',
    'tschechische republik': 'CZ', 'slovakia': 'SK', 'ukraine': 'UA', 'ukrainian ssr': 'UA',
}

# nomi inglesi dei paesi (per tutti quelli che non sono negli alias)
INGLESE = {
    'afghanistan': 'AF', 'albania': 'AL', 'algeria': 'DZ', 'andorra': 'AD', 'angola': 'AO', 'argentina': 'AR', 'armenia': 'AM',
    'australia': 'AU', 'austria': 'AT', 'azerbaijan': 'AZ', 'bahrain': 'BH', 'bangladesh': 'BD', 'barbados': 'BB', 'belgium': 'BE',
    'belize': 'BZ', 'benin': 'BJ', 'bhutan': 'BT', 'bolivia': 'BO', 'botswana': 'BW', 'brazil': 'BR', 'bulgaria': 'BG',
    'burundi': 'BI', 'cambodia': 'KH', 'cameroon': 'CM', 'canada': 'CA', 'chad': 'TD', 'chile': 'CL', 'china': 'CN',
    'colombia': 'CO', 'croatia': 'HR', 'cuba': 'CU', 'cyprus': 'CY', 'denmark': 'DK', 'djibouti': 'DJ', 'dominica': 'DM',
    'ecuador': 'EC', 'egypt': 'EG', 'eritrea': 'ER', 'estonia': 'EE', 'ethiopia': 'ET', 'fiji': 'FJ', 'finland': 'FI',
    'france': 'FR', 'gabon': 'GA', 'gambia': 'GM', 'georgia': 'GE', 'germany': 'DE', 'ghana': 'GH', 'greece': 'GR',
    'grenada': 'GD', 'guatemala': 'GT', 'guinea': 'GN', 'guyana': 'GY', 'haiti': 'HT', 'honduras': 'HN', 'hungary': 'HU',
    'iceland': 'IS', 'india': 'IN', 'indonesia': 'ID', 'iraq': 'IQ', 'ireland': 'IE', 'israel': 'IL', 'italy': 'IT',
    'jamaica': 'JM', 'jordan': 'JO', 'kazakhstan': 'KZ', 'kenya': 'KE', 'kuwait': 'KW', 'kyrgyzstan': 'KG', 'latvia': 'LV',
    'lebanon': 'LB', 'liberia': 'LR', 'libya': 'LY', 'liechtenstein': 'LI', 'lithuania': 'LT', 'madagascar': 'MG',
    'malawi': 'MW', 'malaysia': 'MY', 'maldives': 'MV', 'mali': 'ML', 'malta': 'MT', 'mauritania': 'MR', 'mauritius': 'MU',
    'mexico': 'MX', 'monaco': 'MC', 'mongolia': 'MN', 'montenegro': 'ME', 'morocco': 'MA', 'mozambique': 'MZ', 'myanmar': 'MM',
    'namibia': 'NA', 'nepal': 'NP', 'netherlands': 'NL', 'nicaragua': 'NI', 'niger': 'NE', 'nigeria': 'NG', 'norway': 'NO',
    'oman': 'OM', 'pakistan': 'PK', 'panama': 'PA', 'paraguay': 'PY', 'peru': 'PE', 'philippines': 'PH', 'poland': 'PL',
    'portugal': 'PT', 'qatar': 'QA', 'romania': 'RO', 'rwanda': 'RW', 'senegal': 'SN', 'serbia': 'RS', 'singapore': 'SG',
    'slovenia': 'SI', 'somalia': 'SO', 'spain': 'ES', 'sudan': 'SD', 'suriname': 'SR', 'sweden': 'SE', 'switzerland': 'CH',
    'tajikistan': 'TJ', 'tanzania': 'TZ', 'thailand': 'TH', 'togo': 'TG', 'tonga': 'TO', 'tunisia': 'TN', 'turkey': 'TR',
    'turkmenistan': 'TM', 'uganda': 'UG', 'uruguay': 'UY', 'uzbekistan': 'UZ', 'venezuela': 'VE', 'yemen': 'YE',
    'zambia': 'ZM', 'zimbabwe': 'ZW', 'greenland': 'GL', 'samoa': 'WS', 'papua new guinea': 'PG', 'south sudan': 'SS',
    'eswatini': 'SZ', 'swaziland': 'SZ', 'lesotho': 'LS', 'seychelles': 'SC', 'comoros': 'KM', 'macau': 'MO', 'japan': 'JP',
}

_cache = {}


def _norm(s):
    s = re.sub(r'\s+', ' ', (s or '').replace('_', ' ')).strip().lower()
    return s


def codice(testo):
    """Codice ISO di due lettere, 'XX' se il paese non si sa."""
    if testo in _cache:
        return _cache[testo]
    s = _norm(testo)
    c = ALIAS.get(s) or INGLESE.get(s)
    if not c:
        t = unicodedata.normalize('NFD', s).encode('ascii', 'ignore').decode()
        c = ALIAS.get(t) or INGLESE.get(t)
    if not c and len(s) == 2 and s.upper() in CENTRO:
        c = s.upper()
    c = c if c in CENTRO else 'XX'
    _cache[testo] = c
    return c
