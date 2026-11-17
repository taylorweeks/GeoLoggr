"""GeoLoggr — GeoGuessr ranked duels + team duels tracker.

Tabs: Dashboard · Duels Analysis · Team Duels Analysis · Duels Log · Team Duels Log (+ hidden Chart Data)
Both logs are Excel Tables with the same layout (one cell per game), and both analysis tabs run the same tests.
usage:
  python build_workbook.py GeoLoggr.xlsx                    a blank workbook, ready for the extension
  python build_workbook.py GeoLoggr.xlsx --history old.xlsx  pre-load team duels history from a sheet named "ELO"
                                                              (columns: Date, Game #, Mode, ELO Change, rating after)
Needs: Python 3.9+ and openpyxl (pip install openpyxl).
"""
import sys, datetime, zipfile, shutil
import openpyxl
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.formatting.rule import CellIsRule, FormulaRule
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.table import Table, TableColumn, TableFormula, TableStyleInfo
from openpyxl.chart import ScatterChart, BarChart, Reference, Series
from openpyxl.chart.series import SeriesLabel
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.chart.label import DataLabelList
from openpyxl.comments import Comment
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.workbook.properties import CalcProperties
from openpyxl.utils import get_column_letter as L
from openpyxl.chart.title import Title
from openpyxl.chart.text import RichText, Text
from openpyxl.drawing.text import Paragraph, ParagraphProperties, CharacterProperties, RegularTextRun, Font as DFont
from openpyxl.chart.legend import Legend


def _cp(size, bold=False, color='404040'):
    return CharacterProperties(sz=int(size * 100), b=bold, solidFill=color, latin=DFont(typeface='Arial'))


def _rich(size, bold=False, color='404040', rot=None):
    from openpyxl.chart.text import RichTextProperties
    bp = RichTextProperties(rot=rot, vert='horz') if rot is not None else RichTextProperties()
    return RichText(bodyPr=bp, p=[Paragraph(pPr=ParagraphProperties(defRPr=_cp(size, bold, color)), endParaRPr=_cp(size, bold, color))])


def _title(text, size, bold=True, color='1F2A37', rot=None):
    from openpyxl.chart.text import RichTextProperties
    cp = _cp(size, bold, color)
    bp = RichTextProperties(rot=rot, vert='horz') if rot is not None else RichTextProperties()
    rich = RichText(bodyPr=bp, p=[Paragraph(pPr=ParagraphProperties(defRPr=cp), r=[RegularTextRun(rPr=cp, t=text)])])
    return Title(tx=Text(rich=rich), overlay=False)


def style_chart(ch, title, xtitle, ytitle, yfmt='General'):
    """Same look for every chart: bold title, small grey axis text, legend under the plot, never overlapping."""
    ch.title = _title(title, 12)
    ch.x_axis.title = _title(xtitle, 9, bold=False, color='595959')
    ch.y_axis.title = _title(ytitle, 9, bold=False, color='595959', rot=-5400000)
    ch.x_axis.txPr = _rich(8.5, color='595959'); ch.y_axis.txPr = _rich(8.5, color='595959')
    ch.x_axis.delete = False; ch.y_axis.delete = False
    ch.x_axis.tickLblPos = 'low'; ch.y_axis.tickLblPos = 'low'
    ch.x_axis.majorTickMark = 'out'; ch.y_axis.majorTickMark = 'none'
    ch.y_axis.number_format = yfmt
    ch.x_axis.number_format = '0'
    axl = GraphicalProperties(); axl.line.solidFill = 'BFBFBF'; ch.x_axis.spPr = axl
    gp = GraphicalProperties(); gp.line.solidFill = 'E6E6E3'; ch.y_axis.majorGridlines.spPr = gp
    ch.x_axis.majorGridlines = None
    ch.legend = Legend(); ch.legend.position = 'b'; ch.legend.overlay = False; ch.legend.txPr = _rich(9, color='404040')
    ch.style = 2
    ch.roundedCorners = False



OUT = sys.argv[1]
SRC = sys.argv[sys.argv.index('--history') + 1] if '--history' in sys.argv else None
BLANK = SRC is None   # no history: empty logs, starting ratings taken from the first recorded games
FONT = 'Arial'
ALL_MODES = ['NM', 'NMPZ', 'Turbo']
COLOR = {'NM': '2A78D6', 'NMPZ': 'EB6834', 'Turbo': '1BAF7A'}
TINT = {'NM': 'DCE8F8', 'NMPZ': 'FBE2D8', 'Turbo': 'D4F0E5'}
DUELS_C, TEAM_C = '5B4BC4', '0F766E'   # format colours (same as the extension)
NAVY = '1F2A37'; INK = '1F1F1E'; MUTED = '6B6A66'; RULE = 'D9DCE0'
GOOD = '1E7B34'; BAD = 'B42318'
HEAD = PatternFill('solid', fgColor=NAVY)
IN_HEAD = PatternFill('solid', fgColor='2A4A6B')
BAND_RGB = 'F3F4F6'
BAND = PatternFill('solid', fgColor=BAND_RGB)
BANDF = PatternFill('solid', fgColor=BAND_RGB, bgColor=BAND_RGB)
INPUT = PatternFill('solid', fgColor='FFF7D6')
thin = Side(style='thin', color=RULE)
UNDER = Border(bottom=thin)
BOX = Border(top=thin, bottom=thin, left=thin, right=thin)
CENTER = Alignment(horizontal='center', vertical='center')
LEFT = Alignment(horizontal='left', vertical='center')
WRAP = Alignment(horizontal='left', vertical='center', wrap_text=True)
SIG_FILL = PatternFill('solid', fgColor='B7E1C1', bgColor='B7E1C1'); SIG_FONT = Font(color='0F5223', bold=True)
BOR_FILL = PatternFill('solid', fgColor='FFE08A', bgColor='FFE08A'); BOR_FONT = Font(color='6B4E00', bold=True)
LEAN = 0.20          # "Leaning" = p below this: a hint, not proof
EXT = 6000           # validation / formatting reach past each table so new rows inherit them


def F(bold=False, color=INK, size=10, italic=False, underline=None):
    return Font(name=FONT, bold=bold, color=color, size=size, italic=italic, underline=underline)


def header_row(ws, row, labels, start_col=1, fills=None, height=24, wrap=True):
    for j, lab in enumerate(labels):
        c = ws.cell(row, start_col + j, lab)
        c.font = F(True, 'FFFFFF', 9)
        c.fill = (fills or {}).get(lab, HEAD)
        c.alignment = Alignment(horizontal='left' if j == 0 else 'center', vertical='center', wrap_text=wrap)
    ws.row_dimensions[row].height = height


def title_block(ws, title, subtitle):
    ws['A1'] = title; ws['A1'].font = F(True, NAVY, 18); ws.row_dimensions[1].height = 30
    ws['A2'] = subtitle; ws['A2'].font = F(italic=True, color=MUTED, size=9)


def pval(p1, n1, p2, n2):
    """two-sided two-proportion z-test p-value (formula text)."""
    pp = f'(({p1})*({n1})+({p2})*({n2}))/(({n1})+({n2}))'
    return f'2*(1-NORMSDIST(ABS((({p1})-({p2}))/SQRT({pp}*(1-{pp})*(1/({n1})+1/({n2}))))))'


# ---------------------------------------------------------------- source data
team_games, team_start = [], 1000
if SRC:
    srcv = openpyxl.load_workbook(SRC, data_only=True)
    sv = srcv['ELO']
    team_games = []
    for r in range(2, sv.max_row + 1):
        mode = sv.cell(r, 3).value
        if mode in (None, ''):
            continue
        dt = sv.cell(r, 1).value
        team_games.append({'date': dt.date() if isinstance(dt, datetime.datetime) else dt, 'mode': mode, 'change': int(sv.cell(r, 4).value)})
    team_start = int(sv.cell(2, 5).value) - team_games[0]['change']
    print('team duels history:', len(team_games), 'games, start', team_start)


FORMATS = [
    dict(key='duel', label='Duels', log='Duels Log', ana='Duels Analysis', table='Duels', modes=ALL_MODES,
         start='StartDuelsELO', total='TotalDuels', games=[], tab=DUELS_C, maxg=2000, ymin=600),
    dict(key='team', label='Team Duels', log='Team Duels Log', ana='Team Duels Analysis', table='TeamDuels', modes=['NM', 'NMPZ', 'Turbo'],
         start='StartTeamELO', total='TotalTeam', games=[] if BLANK else team_games, tab=TEAM_C, maxg=3000, ymin=800),
]

wb = Workbook(); wb.remove(wb.active)
dash = wb.create_sheet('Dashboard')
for f in FORMATS:
    f['ana_ws'] = wb.create_sheet(f['ana'])
for f in FORMATS:
    f['log_ws'] = wb.create_sheet(f['log'])
cdat = wb.create_sheet('Chart Data')
cdat.sheet_state = 'hidden'


def name(n, ref):
    wb.defined_names[n] = DefinedName(n, attr_text=ref)


# ================================================================ game logs
HR, FR = 4, 5
MAPH, MAXMAPS, SHOWMAPS = 5, 60, 15   # analysis-tab helper rows for the map list; maps shown in the table


def build_log(f):
    ws, tbl, modes = f['log_ws'], f['table'], f['modes']
    T = lambda c: f'{tbl}[[#This Row],[{c}]]'
    G = lambda c: f'{tbl}[{c}]'
    blank = f'{T("Mode")}=""'
    mode_f = '""'
    for m in reversed(modes):
        mode_f = f'IF(ISNUMBER({T(m)}),"{m}",{mode_f})'
    chg_f = '+'.join(f'N({T(m)})' for m in modes)
    cols = ([('Date', 15, 'in', None)] + [(m, 8, 'in', None) for m in modes] + [
        ('Map', 20, 'in', None), ('Rounds', 8, 'in', None), ('Your HP', 8, 'in', None), ('Opp HP', 8, 'in', None),
        ('Time', 10, 'in', None), ('Link', 10, 'in', None), ('Opp Rating', 9, 'in', None), ('Rating', 8, 'in', None),
        ('Mode', 8, 'out', mode_f),
        ('ELO Change', 9, 'out', f'IF({blank},"",{chg_f})'),
        ('Game', 8, 'out', f'IF({blank},"",{T("_Idx")})'),
        ('ELO', 8, 'out', f'IF({blank},"",IF(ISNUMBER({T("Rating")}),{T("Rating")},IF(COUNTIFS({G("Rating")},">0",{G("_Idx")},"<"&{T("_Idx")})=0,'
                          f'{f["start"]}+SUMIFS({G("ELO Change")},{G("_Idx")},"<="&{T("_Idx")}),'
                          f'INDEX({G("Rating")},_xlfn.MAXIFS({G("_Idx")},{G("Rating")},">0",{G("_Idx")},"<"&{T("_Idx")}))'
                          f'+SUMIFS({G("ELO Change")},{G("_Idx")},">"&_xlfn.MAXIFS({G("_Idx")},{G("Rating")},">0",{G("_Idx")},"<"&{T("_Idx")}),{G("_Idx")},"<="&{T("_Idx")}))))'),
        ('Result', 8, 'out', f'IF({blank},"",IF({T("ELO Change")}>0,"W","L"))'),
        ('Session', 9, 'out', f'IF({blank},"",SUMIFS({G("_Start")},{G("_Idx")},"<="&{T("_Idx")}))'),
        ('Game in Session', 10, 'out', f'IF({blank},"",COUNTIFS({G("Session")},{T("Session")},{G("_Idx")},"<="&{T("_Idx")}))'),
        ('Days Off', 8, 'out', f'IF({blank},"",IF({T("_SessStart")}=1,"",{T("_Played")}-INDEX({G("_Played")},{T("_SessStart")}-1)))'),
        ('_Idx', 6, 'hid', f'ROW()-{HR}'),
        ('_Played', 11, 'hid', f'IF({T("Date")}<>"",{T("Date")},IFERROR(INDEX({G("Date")},_xlfn.MAXIFS({G("_Idx")},{G("Date")},"<>",{G("_Idx")},"<"&{T("_Idx")})),""))'),
        ('_Start', 6, 'hid', f'IF({blank},"",IF({T("_Idx")}=1,1,IF(OR({T("_Played")}<>INDEX({G("_Played")},{T("_Idx")}-1),'
                             f'AND(ISNUMBER({T("Time")}),ISNUMBER(INDEX({G("Time")},{T("_Idx")}-1)),'
                             f'({T("Time")}-INDEX({G("Time")},{T("_Idx")}-1))*1440>GapMinutes)),1,0)))'),
        ('_Win', 6, 'hid', f'IF({blank},"",IF({T("ELO Change")}>0,1,0))'),
        ('_SessStart', 6, 'hid', f'IF({blank},"",{T("_Idx")}-{T("Game in Session")}+1)'),
        ('_Switch', 8, 'hid', f'IF({blank},"",IF({T("Game in Session")}=1,"First",IF({T("Mode")}=INDEX({G("Mode")},{T("_Idx")}-1),"Same","Switched")))'),
        ('_Weekday', 6, 'hid', f'IF({blank},"",WEEKDAY({T("_Played")},2))'),
        ('_ModeNo', 6, 'hid', f'IF({blank},"",COUNTIFS({G("Mode")},{T("Mode")},{G("_Idx")},"<="&{T("_Idx")}))'),
        ('_Hour', 5, 'hid', f'IF(OR({blank},NOT(ISNUMBER({T("Time")}))),"",HOUR({T("Time")}))'),
        ('_TOD', 8, 'hid', f'IF({T("_Hour")}="","",IF({T("_Hour")}<5,"Night",IF({T("_Hour")}<12,"Morning",IF({T("_Hour")}<17,"Afternoon",IF({T("_Hour")}<22,"Evening","Night")))))'),
        ('_RatingGap', 6, 'hid', f'IF(OR({blank},NOT(ISNUMBER({T("Opp Rating")}))),"",{T("Opp Rating")}-({T("ELO")}-{T("ELO Change")}))'),
        # rating just before the game, and the previous game in the session
        ('_EloBefore', 7, 'hid', f'IF({blank},"",{T("ELO")}-{T("ELO Change")})'),
        ('_PrevChg', 6, 'hid', f'IF(OR({blank},N({T("Game in Session")})<=1),"",INDEX({G("ELO Change")},{T("_Idx")}-1))'),
        ('_PrevMargin', 6, 'hid', f'IF(OR({blank},N({T("Game in Session")})<=1),"",INDEX({G("_Margin")},{T("_Idx")}-1))'),
        # Elo expectation from the two ratings, and its variance (for the over/under-performance test)
        ('_Exp', 6, 'hid', f'IF(OR({blank},NOT(ISNUMBER({T("Opp Rating")}))),"",1/(1+10^(({T("Opp Rating")}-{T("_EloBefore")})/400)))'),
        ('_ExpVar', 6, 'hid', f'IF({T("_Exp")}="","",{T("_Exp")}*(1-{T("_Exp")}))'),
        # rating lost between games (decay): last recorded rating minus this game's rating before
        ('_Decay', 6, 'hid', f'IF(OR({blank},N({T("_Idx")})<=1,NOT(ISNUMBER({T("Rating")}))),"",IF(ISNUMBER(INDEX({G("Rating")},{T("_Idx")}-1)),'
                             f'INDEX({G("Rating")},{T("_Idx")}-1)-({T("Rating")}-{T("ELO Change")}),""))'),
        ('_MapNo', 5, 'hid', f'IF(OR({blank},TRIM({T("Map")})=""),"",COUNTIFS({G("Map")},{T("Map")},{G("_Idx")},"<="&{T("_Idx")}))'),
        ('_SessMin', 6, 'hid', f'IF(OR({blank},NOT(ISNUMBER({T("Time")})),NOT(ISNUMBER(INDEX({G("Time")},{T("_SessStart")})))),"",'
                               f'ROUND(({T("Time")}-INDEX({G("Time")},{T("_SessStart")}))*1440,0))'),
        # regression factors (contiguous block, same order as FACTORS)
        ('_x8Days', 4, 'hid', f'IF(AND(ISNUMBER({T("Days Off")}),N({T("Days Off")})>=8),1,0)'),
        ('_xNMafterNM', 4, 'hid', f'IF(AND({T("Mode")}="NM",{T("_Switch")}="Same"),1,0)'),
        ('_xTueWed', 4, 'hid', f'IF(OR({T("_Weekday")}=2,{T("_Weekday")}=3),1,0)'),
        ('_xLate', 4, 'hid', f'IF(N({T("Game in Session")})>=11,1,0)'),
        ('_xNMPZ', 4, 'hid', f'IF({T("Mode")}="NMPZ",1,0)'),
        ('_xUnderdog', 4, 'hid', f'IF(AND(ISNUMBER({T("_PrevChg")}),N({T("_PrevChg")})<0,N({T("_PrevChg")})>IFERROR(AVERAGEIFS({G("ELO Change")},{G("ELO Change")},"<0"),0)),1,0)'),
        ('_xRating', 6, 'hid', f'N({T("_EloBefore")})/100'),
        ('_xTrend', 5, 'hid', f'N({T("_Idx")})/100'),
        # maps: number each map the first time it appears, so the analysis can list them
        ('_MapFirst', 4, 'hid', f'IF(OR({blank},TRIM({T("Map")})=""),"",IF(COUNTIFS({G("Map")},{T("Map")},{G("_Idx")},"<"&{T("_Idx")})=0,1,""))'),
        # winner's HP left at the end (how close the match was)
        ('_Margin', 6, 'hid', f'IF(OR({blank},NOT(ISNUMBER({T("Your HP")})),NOT(ISNUMBER({T("Opp HP")}))),"",MAX({T("Your HP")},{T("Opp HP")}))'),
        ('_MapKey', 4, 'hid', f'IF({T("_MapFirst")}=1,COUNTIFS({G("_MapFirst")},1,{G("_Idx")},"<="&{T("_Idx")}),"")'),
    ])
    CI = {c[0]: i + 1 for i, c in enumerate(cols)}
    NC = len(cols)
    games = f['games']
    LR = HR + max(1, len(games))
    for c_name, w, kind, f_ in cols:
        j = CI[c_name]
        h = ws.cell(HR, j, c_name)
        h.font = F(True, 'FFFFFF', 9)
        h.fill = PatternFill('solid', fgColor=COLOR[c_name]) if c_name in modes else (IN_HEAD if kind == 'in' else HEAD)
        h.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        ws.column_dimensions[L(j)].width = w
        if kind == 'hid':
            ws.column_dimensions[L(j)].hidden = True
    ws.row_dimensions[HR].height = 30
    for i in range(LR - HR):
        r = FR + i
        if i < len(games):
            g = games[i]
            ws.cell(r, CI['Date'], g['date'])
            ws.cell(r, CI[g['mode']], g['change'])
        for c_name, w, kind, f_ in cols:
            j = CI[c_name]
            if f_:
                ws.cell(r, j, '=' + f_)
            c = ws.cell(r, j)
            c.font = F(color=INK if kind == 'in' else '3F3F3D')
            c.alignment = CENTER
        ws.cell(r, CI['Date']).number_format = 'ddd yyyy-mm-dd'
        ws.cell(r, CI['_Played']).number_format = 'yyyy-mm-dd'
        ws.cell(r, CI['Time']).number_format = 'h:mm AM/PM'
        for m in modes + ['ELO Change']:
            ws.cell(r, CI[m]).number_format = '+0;-0;0'
    tcols = []
    for c_name, w, kind, f_ in cols:
        tc = TableColumn(id=CI[c_name], name=c_name)
        if f_:
            tc.calculatedColumnFormula = TableFormula(attr_text=f_)
        tcols.append(tc)
    tab = Table(displayName=tbl, ref=f'A{HR}:{L(NC)}{LR}')
    tab.tableColumns = tcols
    tab.tableStyleInfo = TableStyleInfo(name='TableStyleLight1', showRowStripes=False, showColumnStripes=False)
    ws.add_table(tab)

    mode_list = ', '.join(modes[:-1]) + ' or ' + modes[-1]
    ws['A1'] = f['log']; ws['A1'].font = F(True, NAVY, 16)
    ws['A2'] = ('The extension fills in every game automatically: nothing to type here. Rating = your rating after the game; the ELO column '
                'uses it, so rating decay between games is picked up. Your HP / Opp HP = health left at the end of the match.')
    ws['A2'].font = F(size=9)
    ws['A3'] = (f'Adding a game by hand (only if ever needed): on the first empty row, type the ELO change in its {mode_list} column; '
                'Date blank = the date above. Ctrl+Shift+; (Mac: ⌘;) enters the current time.')
    ws['A3'].font = F(italic=True, size=9, color=MUTED)
    ws.freeze_panes = f'A{FR}'

    first_m, last_m = L(CI[modes[0]]), L(CI[modes[-1]])
    dvs = [
        (DataValidation(type='date', operator='greaterThan', formula1='43831', allow_blank=True, showErrorMessage=True,
                        errorTitle='Date', error='Enter a date like 2026-11-08, or leave blank to use the date above.'), f'A{FR}:A{EXT}'),
        (DataValidation(type='custom', allow_blank=True, showErrorMessage=True, errorTitle='ELO change',
                        formula1=f'AND(ISNUMBER({first_m}{FR}),{first_m}{FR}=INT({first_m}{FR}),{first_m}{FR}<>0,ABS({first_m}{FR})<=60,'
                                 f'COUNT(${first_m}{FR}:${last_m}{FR})=1)',
                        error=f'Type the ELO change as a whole number (14 or -12) in ONE of the {len(modes)} mode columns.'),
         f'{first_m}{FR}:{last_m}{EXT}'),
        (DataValidation(type='time', operator='between', formula1='0', formula2='0.999999', allow_blank=True, showErrorMessage=True,
                        errorTitle='Time', error='Enter a time like 9:30 PM.'), f'{L(CI["Time"])}{FR}:{L(CI["Time"])}{EXT}'),
        (DataValidation(type='whole', operator='between', formula1='0', formula2='5000', allow_blank=True, showErrorMessage=True,
                        errorTitle='Rating', error='A rating like 1104. Optional.'), f'{L(CI["Opp Rating"])}{FR}:{L(CI["Rating"])}{EXT}'),
        (DataValidation(type='whole', operator='between', formula1='0', formula2='20000', allow_blank=True, showErrorMessage=True,
                        errorTitle='Match details', error='Rounds and HP are whole numbers.'), f'{L(CI["Rounds"])}{FR}:{L(CI["Opp HP"])}{EXT}'),
    ]
    mapdv = DataValidation(type='list', formula1=f"='{f['ana']}'!$T${MAPH}:$T${MAPH + MAXMAPS - 1}", allow_blank=True, showErrorMessage=False)
    dvs.append((mapdv, f'{L(CI["Map"])}{FR}:{L(CI["Map"])}{EXT}'))
    for dv, rng in dvs:
        ws.add_data_validation(dv); dv.add(rng)

    mc, sc, rc, gc = L(CI['Mode']), L(CI['Session']), L(CI['Result']), L(CI['ELO Change'])
    EVEN = f'AND(ISNUMBER(${sc}{FR}),ISEVEN(${sc}{FR}))'
    nxt = f'AND(${mc}{FR - 1}<>"",${mc}{FR - 1}<>"Mode",${mc}{FR}="",COUNT(${first_m}{FR}:${last_m}{FR})=0)'
    ws.conditional_formatting.add(f'A{FR}:{L(CI["Rating"])}{EXT}', FormulaRule(formula=[nxt], fill=PatternFill('solid', fgColor='FFF2B3', bgColor='FFF2B3')))
    for col, pos, neg, bold in [(gc, f'N(${gc}{FR})>0', f'N(${gc}{FR})<0', False), (rc, f'${rc}{FR}="W"', f'${rc}{FR}="L"', True)]:
        rng = f'{col}{FR}:{col}{EXT}'
        ws.conditional_formatting.add(rng, FormulaRule(formula=[f'AND({EVEN},{pos})'], fill=BANDF, font=Font(color=GOOD, bold=bold)))
        ws.conditional_formatting.add(rng, FormulaRule(formula=[f'AND({EVEN},{neg})'], fill=BANDF, font=Font(color=BAD, bold=bold)))
        ws.conditional_formatting.add(rng, FormulaRule(formula=[pos], font=Font(color=GOOD, bold=bold)))
        ws.conditional_formatting.add(rng, FormulaRule(formula=[neg], font=Font(color=BAD, bold=bold)))
    for m in modes:
        col = L(CI[m])
        ws.conditional_formatting.add(f'{col}{FR}:{col}{EXT}', FormulaRule(formula=[f'ISNUMBER({col}{FR})'],
            fill=PatternFill('solid', fgColor=TINT[m], bgColor=TINT[m]), font=Font(bold=True, color=INK)))
        ws.conditional_formatting.add(f'{mc}{FR}:{mc}{EXT}', CellIsRule(operator='equal', formula=[f'"{m}"'], font=Font(bold=True, color=COLOR[m])))
    ws.conditional_formatting.add(f'A{FR}:{L(CI["Days Off"])}{EXT}', FormulaRule(formula=[EVEN], fill=BANDF))
    ws.sheet_properties.tabColor = f['tab']

    f.update(T=T, G=G, CI=CI, MODE=G('Mode'), CHG=G('ELO Change'), WIN=G('_Win'), GAME=G('Game'), ELO=G('ELO'),
             DOFF=G('Days Off'), GIS=G('Game in Session'), SW=G('_Switch'), WD=G('_Weekday'),
             MNO=G('_ModeNo'), SESS=G('Session'), PLAYED=G('_Played'), IDX=G('_Idx'), TOD=G('_TOD'),
             RGAP=G('_RatingGap'), ALL=f'{G("Mode")},"?*"')


for f in FORMATS:
    build_log(f)


# ================================================================ analysis tabs
def build_analysis(f):
    a = f['ana_ws']
    MODE, CHG, WIN, GAME = f['MODE'], f['CHG'], f['WIN'], f['GAME']
    DOFF, GIS, SW, WD = f['DOFF'], f['GIS'], f['SW'], f['WD']
    TOD, RGAP, ALL, G = f['TOD'], f['RGAP'], f['ALL'], f['G']
    EB, PREV, PMARG, EXP, EXPV, DECAY = G('_EloBefore'), G('_PrevChg'), G('_PrevMargin'), G('_Exp'), G('_ExpVar'), G('_Decay')
    tbl, modes = f['table'], f['modes']
    title_block(a, f'{f["label"]} Analysis: where you gain and lose ELO',
                f'{f["label"]} only. Each row is tested against the rest of your {f["label"].lower()} with a two-proportion z-test; '
                'p-value = chance of a gap this big from luck alone.')
    for col, wd in zip('ABCDEFGHIJKLM', [38, 9, 9, 10, 10, 9, 9, 9, 22, 7, 7, 7, 9]):
        a.column_dimensions[col].width = wd
    a.column_dimensions['N'].width = 2
    a.column_dimensions.group('J', 'L', hidden=True, outline_level=1)   # working columns (wins, rest games, rest wins): click + to show
    a['A3'] = 'p-value colours:'; a['A3'].font = F(True, size=9); a['A3'].alignment = Alignment(horizontal='right', vertical='center')
    a.merge_cells('B3:C3'); a['B3'] = 'Significant'; a['B3'].fill = PatternFill('solid', fgColor='B7E1C1'); a['B3'].font = F(True, '0F5223', 9); a['B3'].alignment = CENTER
    a.merge_cells('D3:E3'); a['D3'] = 'Borderline'; a['D3'].fill = PatternFill('solid', fgColor='FFE08A'); a['D3'].font = F(True, '6B4E00', 9); a['D3'].alignment = CENTER
    a['F3'] = ('="Significant = p < "&TEXT(Alpha,"0.00")&" ÷ rows tested in that table (Bonferroni).  Borderline = p < "&TEXT(Alpha,"0.00")&" only.  '
               'Signal also flags Leaning (p < 0.20): a hint worth watching, not proof.  Blank p = fewer than "&MinGames&" games."')
    a['F3'].font = F(size=8, color=MUTED)
    a.row_dimensions[3].height = 20

    def p_cf(col, first, last):
        rng = f'{col}{first}:{col}{last}'
        k = f'MAX(1,COUNT(${col}${first}:${col}${last}))'
        a.conditional_formatting.add(rng, FormulaRule(formula=[f'AND(ISNUMBER({col}{first}),{col}{first}<Alpha/{k})'], fill=SIG_FILL, font=SIG_FONT, stopIfTrue=True))
        a.conditional_formatting.add(rng, FormulaRule(formula=[f'AND(ISNUMBER({col}{first}),{col}{first}<Alpha)'], fill=BOR_FILL, font=BOR_FONT))

    def signal_formula(p, good_test, ktests, good_word, bad_word, prefix=''):
        def lab(level, good):
            arrow = ('▲' if good else '▼') if level != 'Leaning' else ('△' if good else '▽')
            return f'"{arrow} {prefix}{level.lower() if prefix else level} {good_word if good else bad_word}"'
        return (f'=IF({p}="","Too few games",IF({p}<Alpha/{ktests},IF({good_test},{lab("Clearly",1)},{lab("Clearly",0)}),'
                f'IF({p}<Alpha,IF({good_test},{lab("Probably",1)},{lab("Probably",0)}),'
                f'IF({p}<{LEAN},IF({good_test},{lab("Leaning",1)},{lab("Leaning",0)}),"No real difference"))))')

    SIG_STYLES = [('Clearly', True, 'B7E1C1', Font(color='0F5223', bold=True)), ('Probably', True, 'D5EFDB', Font(color=GOOD, bold=True)),
                  ('Leaning', True, 'EEF8F0', Font(color=GOOD)), ('Clearly', False, 'F4C7C3', Font(color='8A1C14', bold=True)),
                  ('Probably', False, 'F8D7D3', Font(color=BAD, bold=True)), ('Leaning', False, 'FCEDEB', Font(color=BAD))]

    def signal_cf(col, first, last, good_words=('better', 'helps')):
        rng = f'{col}{first}:{col}{last}'
        cell = f'{col}{first}'
        good = 'OR(' + ','.join(f'ISNUMBER(SEARCH("{w}",{cell}))' for w in good_words) + ')'
        for word, is_good, fill, font in SIG_STYLES:
            cond = good if is_good else f'NOT({good})'
            a.conditional_formatting.add(rng, FormulaRule(formula=[f'AND(ISNUMBER(SEARCH("{word}",{cell})),{cond})'],
                                                          fill=PatternFill('solid', fgColor=fill, bgColor=fill), font=font))
        a.conditional_formatting.add(rng, FormulaRule(formula=[f'OR({cell}="No real difference",{cell}="Too few games")'], font=Font(color=MUTED)))

    def dir_cf(cols, first, last, tested):
        for col in cols:
            rng = f'{col}{first}:{col}{last}'
            a.conditional_formatting.add(rng, FormulaRule(formula=[f'AND({tested},ISNUMBER({col}{first}),{col}{first}>0)'], font=Font(color=GOOD)))
            a.conditional_formatting.add(rng, FormulaRule(formula=[f'AND({tested},ISNUMBER({col}{first}),{col}{first}<0)'], font=Font(color=BAD)))

    st = {'cur': 5}

    def section_head(title, question):
        a.cell(st['cur'], 1, title).font = F(True, NAVY, 13)
        a.cell(st['cur'] + 1, 1, question).font = F(italic=True, color=MUTED, size=9)

    TH = ['', 'Games', 'Win %', 'Win % rest', 'Difference', 'p-value', 'ELO / game', 'Net ELO', 'Signal', 'wins', 'rest games', 'rest wins']

    def bucket_table(title, question, universe, rows_spec, chart_title):
        if title.startswith('~'):      # a small sub-table under the previous section
            a.cell(st['cur'], 1, title[1:]).font = F(True, NAVY, 11)
            hr = st['cur'] + 1
        elif not title:                # continues the section above, header right away
            hr = st['cur']
        else:
            section_head(title, question)
            hr = st['cur'] + 2
        header_row(a, hr, TH, height=26)
        for j in (10, 11, 12):
            a.cell(hr, j).fill = PatternFill('solid', fgColor='9A9A96')
        U = universe or ALL
        first = hr + 1
        last = first + len(rows_spec) - 1
        for k, (lab, crit) in enumerate(rows_spec):
            r = first + k
            cr = ','.join(crit)
            a.cell(r, 1, lab)
            a.cell(r, 2, f'=COUNTIFS({cr})')
            a.cell(r, 10, f'=COUNTIFS({cr},{WIN},1)')
            a.cell(r, 11, f'=COUNTIFS({U})-B{r}')
            a.cell(r, 12, f'=COUNTIFS({U},{WIN},1)-J{r}')
            a.cell(r, 3, f'=IF(B{r}=0,"–",J{r}/B{r})')
            a.cell(r, 4, f'=IF(K{r}=0,"–",L{r}/K{r})')
            a.cell(r, 5, f'=IFERROR(C{r}-D{r},"–")')
            a.cell(r, 6, f'=IF(OR(B{r}<MinGames,K{r}<MinGames),"",IFERROR({pval(f"C{r}", f"B{r}", f"D{r}", f"K{r}")},""))')
            a.cell(r, 7, f'=IF(B{r}=0,"–",H{r}/B{r})')
            a.cell(r, 8, f'=SUMIFS({CHG},{cr})')
            a.cell(r, 9, signal_formula(f'F{r}', f'E{r}>0', f'MAX(1,COUNT($F${first}:$F${last}))', 'better', 'worse'))
            for j, fmt in zip(range(2, 13), ['0', '0.0%', '0.0%', '+0.0%;-0.0%;0.0%', '0.000', '+0.00;-0.00;0.00', '+#,##0;-#,##0;0', 'General', '0', '0', '0']):
                c = a.cell(r, j); c.number_format = fmt; c.alignment = CENTER; c.border = UNDER
                c.font = F(size=9 if j < 10 else 8, color=INK if j < 10 else '8A8A86')
            a.cell(r, 1).font = F(size=9); a.cell(r, 1).border = UNDER
        p_cf('F', first, last)
        signal_cf('I', first, last)
        dir_cf('EGH', first, last, f'$F{first}<>""')
        a.conditional_formatting.add(f'A{first}:H{last}', FormulaRule(formula=[f'$F{first}=""'], font=Font(color='A3A29E', italic=True)))
        st['cur'] = last + 3

    c_ = lambda col, v: f'{col},"{v}"'
    c_n = lambda col, v: f'{col},{v}'

    # ---- 1. regression
    FACTORS = [('8+ days off', '_x8Days'), ('NM right after NM', '_xNMafterNM'), ('Tuesday or Wednesday', '_xTueWed'),
               ('Game 11+ of a session', '_xLate'), ('Playing NMPZ (vs other modes)', '_xNMPZ'),
               ('Right after losing as the underdog', '_xUnderdog'), ('Each 100 ELO higher rating', '_xRating'),
               ('Each 100 games played (trend)', '_xTrend')]
    nX = len(FACTORS)
    LIN = f'LINEST({WIN},{tbl}[[{FACTORS[0][1]}]:[{FACTORS[-1][1]}]],TRUE,TRUE)'
    section_head('1. All factors at once',
                 'One regression with every factor together: each effect is the change in your chance of winning with that factor present, '
                 'holding the others fixed. This untangles overlaps (e.g. long breaks that happened to start on a Tuesday).')
    hr = st['cur'] + 2
    header_row(a, hr, ['Factor', 'Games with it', 'Effect on win %', '± (95%)', 'Effect on ELO / game', 'p-value', 'Games to confirm', '', 'Signal'], height=36)
    rfirst = hr + 1; rlast = hr + nX
    swing = f'(AVERAGEIFS({CHG},{CHG},">0")-AVERAGEIFS({CHG},{CHG},"<0"))'
    kk = f'MAX(1,COUNT($F${rfirst}:$F${rlast}))'
    for j, (lab, col) in enumerate(FACTORS, 1):
        r = rfirst + j - 1
        a.cell(r, 1, lab)
        a.cell(r, 2, '' if col in ('_xTrend', '_xRating') else f'=SUM({tbl}[{col}])')
        a.cell(r, 3, f'=IF({f["total"]}<MinGames,"–",IFERROR(IF(INDEX({LIN},2,{nX + 1 - j})=0,"–",INDEX({LIN},1,{nX + 1 - j})),"–"))')
        a.cell(r, 4, f'=IF({f["total"]}<MinGames,"–",IFERROR(IF(INDEX({LIN},2,{nX + 1 - j})=0,"–",1.96*INDEX({LIN},2,{nX + 1 - j})),"–"))')
        a.cell(r, 5, f'=IFERROR(C{r}*{swing},"–")')
        a.cell(r, 6, f'=IF({f["total"]}<MinGames,"",IFERROR(TDIST(ABS(INDEX({LIN},1,{nX + 1 - j})/INDEX({LIN},2,{nX + 1 - j})),INDEX({LIN},4,2),2),""))')
        a.cell(r, 7, f'=IFERROR(IF(F{r}<Alpha/{kk},"Confirmed",ROUNDUP({f["total"]}*((NORMSINV(1-Alpha/(2*{kk}))+0.84)*(D{r}/1.96)/ABS(C{r}))^2,-1)),"–")')
        a.cell(r, 9, signal_formula(f'F{r}', f'C{r}>0', kk, 'better', 'worse'))
        for jj, fmt in zip(range(2, 10), ['#,##0', '+0.0%;-0.0%;0.0%', '±0.0%', '+0.0;-0.0;0.0', '0.000', '#,##0', '@', 'General']):
            c = a.cell(r, jj); c.number_format = fmt; c.alignment = CENTER; c.border = UNDER; c.font = F(size=9)
        a.cell(r, 1).font = F(size=9, bold=True); a.cell(r, 1).border = UNDER
    p_cf('F', rfirst, rlast)
    signal_cf('I', rfirst, rlast)
    dir_cf('CE', rfirst, rlast, f'$F{rfirst}<>""')
    a.cell(rlast + 1, 1, ('"Games to confirm" = roughly how many games in total the log needs before an effect this size would turn green, '
                          'if it is real. Effects on ELO assume your usual gain and loss per game.')).font = F(italic=True, color=MUTED, size=8)
    a.cell(rlast + 2, 1, ('"Losing as the underdog" = a loss smaller than your average loss, which GeoGuessr gives when the opponent was stronger. '
                          'Rating is in the model so the other effects are measured at the same rating.')).font = F(italic=True, color=MUTED, size=8)
    st['cur'] = rlast + 5

    # ---- 2. your level
    # hidden AB5: estimated level (last up to 500 games): where your win % meets your break-even win %
    LVL = f"'{a.title}'!$AB$5"
    wn = f'MIN(500,{f["total"]})'
    rng = lambda col: f'INDEX({col},{f["total"]}-{wn}+1):INDEX({col},{f["total"]})'
    LINW = f'LINEST({rng(WIN)},{rng(EB)},TRUE,TRUE)'
    BE = f'(-AVERAGEIFS({CHG},{CHG},"<0")/(AVERAGEIFS({CHG},{CHG},">0")-AVERAGEIFS({CHG},{CHG},"<0")))'
    a['AB4'] = 'slope'; a['AC4'] = 'intercept'; a['AD4'] = 'p'; a['AE4'] = 'break-even'
    a['AC5'] = f'=IF({f["total"]}<100,"",IFERROR(INDEX({LINW},1,2),""))'
    a['AD5'] = f'=IF({f["total"]}<100,"",IFERROR(TDIST(ABS(INDEX({LINW},1,1)/INDEX({LINW},2,1)),INDEX({LINW},4,2),2),""))'
    a['AE5'] = f'=IFERROR({BE},"")'
    a['AA4'] = 'slope'; a['AA5'] = f'=IF({f["total"]}<100,"",IFERROR(INDEX({LINW},1,1),""))'
    a['AB5'] = '=IF(OR(AA5="",AD5=""),"Not clear yet",IF(AND(AA5<0,AD5<0.2),ROUND((AE5-AC5)/AA5,0),"Not clear yet"))'
    for col in ('AA', 'AB', 'AC', 'AD', 'AE'):
        a.column_dimensions[col].hidden = True
    name(f'Level{f["key"].title()}', LVL)
    section_head('2. Your level', 'Where your rating would settle if you keep playing like your last 500 games: the rating at which your win % equals '
                                  'your break-even win %. Above it you tend to lose ELO; below it you tend to gain. Needs 100+ games.')
    hr = st['cur'] + 2
    cur = f'INDEX({f["ELO"]},MATCH(MAX({GAME}),{GAME},0))'
    lv_rows = [('Estimated level', f'={LVL}', '0'),
               ('Your rating now', f'=IFERROR({cur},"–")', '0'),
               ('Rating minus level', f'=IFERROR({cur}-{LVL},"–")', '+0;-0;0'),
               ('Expected win % at your rating now', f'=IFERROR(MAX(0,MIN(1,AC5+AA5*{cur})),"–")', '0.0%'),
               ('Win % change per 100 ELO', f'=IFERROR(AA5*100,"–")', '+0.0%;-0.0%;0.0%'),
               ('p-value: rating really predicts results', '=IF(AD5="","",AD5)', '0.000')]
    for k, (lab, form, fmt) in enumerate(lv_rows):
        r = hr + k
        a.cell(r, 1, lab).font = F(size=9, bold=(k == 0)); a.cell(r, 1).border = UNDER
        c = a.cell(r, 2, form); c.number_format = fmt; c.alignment = CENTER; c.border = UNDER; c.font = F(size=11 if k == 0 else 9, bold=(k == 0), color=NAVY if k == 0 else INK)
    a.conditional_formatting.add(f'B{hr + 2}', FormulaRule(formula=[f'AND(ISNUMBER(B{hr + 2}),B{hr + 2}<0)'], font=Font(color=GOOD, bold=True)))
    a.conditional_formatting.add(f'B{hr + 2}', FormulaRule(formula=[f'AND(ISNUMBER(B{hr + 2}),B{hr + 2}>0)'], font=Font(color=BAD, bold=True)))
    p_cf('B', hr + 5, hr + 5)
    a.cell(hr + len(lv_rows), 1, 'Below your level (green) = the climb is the likely direction; above it (red) = expect to give some back.').font = F(italic=True, color=MUTED, size=8)
    st['cur'] = hr + len(lv_rows) + 2
    a['AF4'] = 'level (number)'; a['AF5'] = '=IF(ISNUMBER(AB5),AB5,-1E9)'
    a.column_dimensions['AF'].hidden = True
    LV = f"'{a.title}'!$AF$5"
    guard = f'{EB},"<"&IF(ISNUMBER({LVL}),1E9,-1E9)'   # no level yet: every row stays empty
    bucket_table('', '', f'{guard}',
                 [('="50+ below your level ("&IFERROR(TEXT({LVL}-50,"0"),"–")&" or lower)"'.replace('{LVL}', LVL), [guard, f'{EB},"<"&({LV}-50)']),
                  ('Up to 50 below your level', [guard, f'{EB},">="&({LV}-50)', f'{EB},"<"&{LV}']),
                  ('Up to 50 above your level', [guard, f'{EB},">="&{LV}', f'{EB},"<"&({LV}+50)']),
                  ('="50+ above your level ("&IFERROR(TEXT({LVL}+50,"0"),"–")&" or higher)"'.replace('{LVL}', LVL), [guard, f'{EB},">="&({LV}+50)'])],
                 'Win % by rating vs level')

    # ---- 3. opponents: actual vs expected
    section_head('3. Opponents: actual vs expected', 'Your wins against what the two ratings predicted (Elo formula). Positive = you beat the odds. '
                                                     'Fills in as Opp Rating is logged (the extension records it).')
    hr = st['cur'] + 2
    header_row(a, hr, ['', 'Games', 'Win %', 'Expected win %', 'Difference', 'p-value', 'ELO / game', 'Wins above expected', 'Signal'], height=36)
    RGAPc = f['RGAP']
    orows = [('All rated games', [])] + [(m, [f'{MODE},"{m}"']) for m in modes] + [
        ('Opponent 50+ higher (upset chances)', [f'{RGAPc},">=50"']), ('Opponent 15–50 higher', [f'{RGAPc},">=15"', f'{RGAPc},"<50"']),
        ('Within 15', [f'{RGAPc},">-15"', f'{RGAPc},"<15"']), ('Opponent 15–50 lower', [f'{RGAPc},"<=-15"', f'{RGAPc},">-50"']),
        ('Opponent 50+ lower (must-wins)', [f'{RGAPc},"<=-50"'])]
    ofirst = hr + 1; olast = hr + len(orows)
    for k, (lab, crit) in enumerate(orows):
        r = ofirst + k
        cr = ','.join([f'{EXP},">=0"'] + crit)
        a.cell(r, 1, lab).font = F(size=9, bold=(k == 0)); a.cell(r, 1).border = UNDER
        if lab in COLOR: a.cell(r, 1).font = F(size=9, bold=True, color=COLOR[lab])
        a.cell(r, 2, f'=COUNTIFS({cr})')
        a.cell(r, 3, f'=IF(B{r}=0,"–",COUNTIFS({cr},{WIN},1)/B{r})')
        a.cell(r, 4, f'=IF(B{r}=0,"–",SUMIFS({EXP},{cr})/B{r})')
        a.cell(r, 5, f'=IFERROR(C{r}-D{r},"–")')
        a.cell(r, 6, f'=IF(B{r}<MinGames,"",IFERROR(2*(1-NORMSDIST(ABS(COUNTIFS({cr},{WIN},1)-SUMIFS({EXP},{cr}))/SQRT(SUMIFS({EXPV},{cr})))),""))')
        a.cell(r, 7, f'=IF(B{r}=0,"–",SUMIFS({CHG},{cr})/B{r})')
        a.cell(r, 8, f'=IF(B{r}=0,"–",COUNTIFS({cr},{WIN},1)-SUMIFS({EXP},{cr}))')
        a.cell(r, 9, signal_formula(f'F{r}', f'E{r}>0', f'MAX(1,COUNT($F${ofirst}:$F${olast}))', 'better', 'worse'))
        for j, fmt in zip(range(2, 10), ['0', '0.0%', '0.0%', '+0.0%;-0.0%;0.0%', '0.000', '+0.00;-0.00;0.00', '+0.0;-0.0;0.0', 'General']):
            c = a.cell(r, j); c.number_format = fmt; c.alignment = CENTER; c.border = UNDER; c.font = F(size=9, bold=(k == 0))
    p_cf('F', ofirst, olast)
    signal_cf('I', ofirst, olast)
    dir_cf('EGH', ofirst, olast, f'$F{ofirst}<>""')
    a.conditional_formatting.add(f'A{ofirst}:H{olast}', FormulaRule(formula=[f'$F{ofirst}=""'], font=Font(color='A3A29E', italic=True)))
    a.cell(olast + 1, 1, 'Signal reads "better" when you win more than the ratings predicted. The opponent rows double as your upset rate and your must-win record.').font = F(italic=True, color=MUTED, size=8)
    st['cur'] = olast + 4

    # ---- 4. breaks + rating decay
    bucket_table('4. Coming back from a break', 'Does time off cost you? Compared within games that follow a break (all sessions after the first).',
                 f'{DOFF},">=0"',
                 [('1 day off', [c_n(DOFF, 1)]), ('2–3 days off', [c_(DOFF, '>=2'), c_(DOFF, '<=3')]),
                  ('4–7 days off', [c_(DOFF, '>=4'), c_(DOFF, '<=7')]), ('8+ days off', [c_(DOFF, '>=8')]),
                  ('8+ days off: first 5 games back', [c_(DOFF, '>=8'), c_(GIS, '<=5')])],
                 'Win % by days off')
    top = st['cur'] - 1
    a.cell(top, 1, 'Rating lost to decay while away').font = F(True, NAVY, 11)
    header_row(a, top + 1, ['Break', 'Breaks with ratings', 'Avg ELO lost', 'Most lost', 'Total lost'], height=30)
    drows = [('1 day off', [c_n(DOFF, 1)]), ('2–3 days off', [c_(DOFF, '>=2'), c_(DOFF, '<=3')]),
             ('4–7 days off', [c_(DOFF, '>=4'), c_(DOFF, '<=7')]), ('8+ days off', [c_(DOFF, '>=8')])]
    for k, (lab, crit) in enumerate(drows):
        r = top + 2 + k
        cr = ','.join(crit + [f'{GIS},1', f'{DECAY},">-99999"'])
        a.cell(r, 1, lab).font = F(size=9); a.cell(r, 1).border = UNDER
        a.cell(r, 2, f'=COUNTIFS({cr})')
        a.cell(r, 3, f'=IFERROR(AVERAGEIFS({DECAY},{cr}),"–")')
        a.cell(r, 4, f'=IF(B{r}=0,"–",_xlfn.MAXIFS({DECAY},{cr}))')
        a.cell(r, 5, f'=SUMIFS({DECAY},{cr})')
        for j, fmt in zip(range(2, 6), ['0', '0.0', '0', '0']):
            c = a.cell(r, j); c.number_format = fmt; c.alignment = CENTER; c.border = UNDER; c.font = F(size=9)
    a.conditional_formatting.add(f'C{top + 2}:E{top + 5}', FormulaRule(formula=[f'AND(ISNUMBER(C{top + 2}),C{top + 2}>0)'], font=Font(color=BAD)))
    a.cell(top + 6, 1, 'Your last recorded rating minus your rating going into the first game back. Fills in from games the extension records (it saves your rating).').font = F(italic=True, color=MUTED, size=8)
    st['cur'] = top + 9

    # ---- 5. the previous game
    AVL = f'IFERROR(AVERAGEIFS({CHG},{CHG},"<0"),0)'
    bucket_table('5. After the previous game', 'Win % in the next game of the session, by how the previous one went. '
                 '"As the underdog" = a loss smaller than your average loss (the opponent was stronger).', f'{GIS},">1"',
                 [('After a win', [f'{PREV},">0"']),
                  ('After a loss as the favourite', [f'{PREV},"<="&{AVL}']),
                  ('After a loss as the underdog', [f'{PREV},"<0"', f'{PREV},">"&{AVL}']),
                  ('After a blowout loss (opponent kept 4,000+ HP)', [f'{PREV},"<0"', f'{PMARG},">=4000"']),
                  ('After a close loss', [f'{PREV},"<0"', f'{PMARG},"<="&CloseHP']),
                  ('After a close win', [f'{PREV},">0"', f'{PMARG},"<="&CloseHP'])],
                 'Win % after the previous game')

    bucket_table('6. Day of the week', 'Are some days worse? With 7 days tested, only big gaps pass the correction.', None,
                 [(dn, [c_n(WD, k)]) for k, dn in enumerate(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], 1)],
                 'Win % by day of week')
    bucket_table('7. Time of day', 'Fills in as games with a Time are logged (the extension records it).', f'{TOD},"?*"',
                 [('Morning (5 am–noon)', [c_(TOD, 'Morning')]), ('Afternoon (noon–5 pm)', [c_(TOD, 'Afternoon')]),
                  ('Evening (5–10 pm)', [c_(TOD, 'Evening')]), ('Night (10 pm–5 am)', [c_(TOD, 'Night')])],
                 'Win % by time of day')
    SMIN = G('_SessMin')
    bucket_table('8. Time into the session', 'Win % by how long you had been playing that day (clock time, not games). Fills in as timed games are logged.',
                 f'{SMIN},">=0"',
                 [('First 30 minutes', [f'{SMIN},"<30"']), ('30–60 minutes in', [f'{SMIN},">=30"', f'{SMIN},"<60"']),
                  ('1–2 hours in', [f'{SMIN},">=60"', f'{SMIN},"<120"']), ('2+ hours in', [f'{SMIN},">=120"'])],
                 'Win % by time into session')

    # ---- 7. maps
    MAP = G('Map')
    # hidden helper (T:V): every map in order of first appearance, its games, and a sort key (most games first)
    for k in range(MAXMAPS):
        r = MAPH + k
        a.cell(r, 20, f'=IFERROR(INDEX({MAP},MATCH({k + 1},{G("_MapKey")},0)),"")')
        a.cell(r, 21, f'=IF(T{r}="",0,COUNTIFS({MAP},T{r},{ALL}))')
        a.cell(r, 22, f'=IF(U{r}=0,-{k + 1},U{r}+({MAXMAPS + 1}-{k + 1})/1000)')
    for col in 'TUV':
        a.column_dimensions[col].hidden = True
    keys = f'$V${MAPH}:$V${MAPH + MAXMAPS - 1}'
    section_head('9. Maps', f'Your most-played maps (up to {SHOWMAPS}), each against all your other games. '
                            'Fills in as the Map column is logged (the extension records it). The last columns show which mode does best on each map.')
    hr = st['cur'] + 2
    heads = TH + [f'{m} ELO / game' for m in modes]
    header_row(a, hr, heads, height=26)
    for j in (10, 11, 12):
        a.cell(hr, j).fill = PatternFill('solid', fgColor='9A9A96')
    for i, m in enumerate(modes):
        a.cell(hr, 13 + i).fill = PatternFill('solid', fgColor=COLOR[m])
        a.column_dimensions[L(13 + i)].width = 10
    first = hr + 1; last = first + SHOWMAPS - 1
    for i in range(SHOWMAPS):
        r = first + i
        key = f'LARGE({keys},{i + 1})'
        a.cell(r, 1, f'=IFERROR(IF({key}<1,"",INDEX($T${MAPH}:$T${MAPH + MAXMAPS - 1},MATCH({key},{keys},0))),"")')
        has = f'$A{r}=""'
        cr = f'{MAP},$A{r},{ALL}'
        a.cell(r, 2, f'=IF({has},"",COUNTIFS({cr}))')
        a.cell(r, 10, f'=IF({has},"",COUNTIFS({cr},{WIN},1))')
        a.cell(r, 11, f'=IF({has},"",COUNTIFS({ALL})-B{r})')
        a.cell(r, 12, f'=IF({has},"",COUNTIFS({ALL},{WIN},1)-J{r})')
        a.cell(r, 3, f'=IF({has},"",J{r}/B{r})')
        a.cell(r, 4, f'=IF({has},"",IF(K{r}=0,"–",L{r}/K{r}))')
        a.cell(r, 5, f'=IF({has},"",IFERROR(C{r}-D{r},"–"))')
        a.cell(r, 6, f'=IF({has},"",IF(OR(B{r}<MinGames,K{r}<MinGames),"",IFERROR({pval(f"C{r}", f"B{r}", f"D{r}", f"K{r}")},"")))')
        a.cell(r, 7, f'=IF({has},"",H{r}/B{r})')
        a.cell(r, 8, f'=IF({has},"",SUMIFS({CHG},{cr}))')
        a.cell(r, 9, '=IF($A{r}="","",'.format(r=r) + signal_formula(f'F{r}', f'E{r}>0', f'MAX(1,COUNT($F${first}:$F${last}))', 'better', 'worse')[1:] + ')')
        for k_, m in enumerate(modes):
            mc = f'COUNTIFS({MAP},$A{r},{MODE},"{m}")'
            a.cell(r, 13 + k_, f'=IF({has},"",IF({mc}<5,"–",SUMIFS({CHG},{MAP},$A{r},{MODE},"{m}")/{mc}))')
        for j, fmt in zip(range(2, 13 + len(modes)), ['0', '0.0%', '0.0%', '+0.0%;-0.0%;0.0%', '0.000', '+0.00;-0.00;0.00', '+#,##0;-#,##0;0', 'General', '0', '0', '0']
                          + ['+0.00;-0.00;0.00'] * len(modes)):
            c = a.cell(r, j); c.number_format = fmt; c.alignment = CENTER; c.border = UNDER
            c.font = F(size=9 if j < 10 or j > 12 else 8, color=INK if (j < 10 or j > 12) else '8A8A86')
        a.cell(r, 1).font = F(size=9); a.cell(r, 1).border = UNDER
    p_cf('F', first, last)
    signal_cf('I', first, last)
    dir_cf('EGH', first, last, f'$F{first}<>""')
    a.conditional_formatting.add(f'A{first}:H{last}', FormulaRule(formula=[f'AND($A{first}<>"",$F{first}="")'], font=Font(color='A3A29E', italic=True)))
    # best mode on each map (5+ games of it there): bold green; worst: red
    mfirst, mlast = L(13), L(12 + len(modes))
    rng = f'{mfirst}{first}:{mlast}{last}'
    a.conditional_formatting.add(rng, FormulaRule(formula=[f'AND(ISNUMBER({mfirst}{first}),COUNT(${mfirst}{first}:${mlast}{first})>1,{mfirst}{first}=MAX(${mfirst}{first}:${mlast}{first}))'], font=Font(color=GOOD, bold=True)))
    a.conditional_formatting.add(rng, FormulaRule(formula=[f'AND(ISNUMBER({mfirst}{first}),COUNT(${mfirst}{first}:${mlast}{first})>1,{mfirst}{first}=MIN(${mfirst}{first}:${mlast}{first}))'], font=Font(color=BAD)))
    a.cell(last + 1, 1, 'Mode columns need 5+ games of that mode on the map. Green = best mode on that map, red = worst.').font = F(italic=True, color=MUTED, size=8)
    a.cell(last + 2, 1, f'=IF(COUNTIF($T${MAPH}:$T${MAPH + MAXMAPS - 1},"?*")>{SHOWMAPS},"+ "&(COUNTIF($T${MAPH}:$T${MAPH + MAXMAPS - 1},"?*")-{SHOWMAPS})&" less-played maps not shown","")').font = F(italic=True, color=MUTED, size=8)
    st['cur'] = last + 3
    MNO2 = G('_MapNo')
    bucket_table('~Map familiarity: are new maps costing you?', '', f'{MNO2},">0"',
                 [('A map\'s first 3 games', [f'{MNO2},"<=3"']), ('Games 4–10 on a map', [f'{MNO2},">=4"', f'{MNO2},"<=10"']),
                  ('Game 11+ on a map', [f'{MNO2},">=11"'])], 'Map familiarity')

    # ---- 10. match length
    RND, MARG, YHP, OHP = G('Rounds'), G('_Margin'), G('Your HP'), G('Opp HP')
    bucket_table('10. Match length', 'Win % by how many rounds the match lasted. Short matches are usually one-sided; long ones are close. '
                 'Fills in as Rounds is logged (the extension records it).', f'{RND},">0"',
                 [('5 rounds or fewer', [c_(RND, '>0'), c_(RND, '<=5')]), ('6–7 rounds', [c_(RND, '>=6'), c_(RND, '<=7')]),
                  ('8–9 rounds', [c_(RND, '>=8'), c_(RND, '<=9')]), ('10+ rounds', [c_(RND, '>=10')])],
                 'Win % by match length')

    # ---- 9. how close the match was
    bucket_table('11. How close the match was', 'Win % in close matches (decided by a little HP) vs comfortable ones and blowouts: '
                 'how you do when it comes down to the wire. The close-match line is in Settings.', f'{MARG},">=0"',
                 [('="Close: winner left with "&TEXT(CloseHP,"#,##0")&" HP or less"', [f'{MARG},"<="&CloseHP']),
                  ('="Comfortable: "&TEXT(CloseHP+1,"#,##0")&"–3,999 HP left"', [f'{MARG},">"&CloseHP', c_(MARG, '<4000')]),
                  ('Blowout: 4,000+ HP left', [c_(MARG, '>=4000')])],
                 'Win % by closeness')
    # how your matches go, by mode
    top = st['cur']
    a.cell(top, 1, 'How your matches go, by mode').font = F(True, NAVY, 11)
    hr = top + 1
    heads = ['Mode', 'Games', 'Avg rounds', 'Rounds in wins', 'Rounds in losses', 'HP left when you win', 'Opp HP left when you lose', 'Close matches', 'Win % when close']
    header_row(a, hr, heads, height=36)
    rows_ = modes + ['All']
    for k, m in enumerate(rows_):
        r = hr + 1 + k
        mc = f'{MODE},"{m}",' if m != 'All' else ''
        has = f'{mc}{MARG},">=0"'
        a.cell(r, 1, m if m != 'All' else 'All modes')
        a.cell(r, 2, f'=COUNTIFS({has})')
        a.cell(r, 3, f'=IFERROR(AVERAGEIFS({RND},{mc}{RND},">0"),"–")')
        a.cell(r, 4, f'=IFERROR(AVERAGEIFS({RND},{mc}{RND},">0",{WIN},1),"–")')
        a.cell(r, 5, f'=IFERROR(AVERAGEIFS({RND},{mc}{RND},">0",{WIN},0),"–")')
        a.cell(r, 6, f'=IFERROR(AVERAGEIFS({YHP},{has},{WIN},1),"–")')
        a.cell(r, 7, f'=IFERROR(AVERAGEIFS({OHP},{has},{WIN},0),"–")')
        a.cell(r, 8, f'=IFERROR(COUNTIFS({mc}{MARG},"<="&CloseHP)/B{r},"–")')
        a.cell(r, 9, f'=IFERROR(COUNTIFS({mc}{MARG},"<="&CloseHP,{WIN},1)/COUNTIFS({mc}{MARG},"<="&CloseHP),"–")')
        for j, fmt in zip(range(2, 10), ['0', '0.0', '0.0', '0.0', '#,##0', '#,##0', '0%', '0%']):
            c = a.cell(r, j); c.number_format = fmt; c.alignment = CENTER; c.border = UNDER; c.font = F(size=9, bold=(m == 'All'))
        a.cell(r, 1).font = F(size=9, bold=(m == 'All')); a.cell(r, 1).border = UNDER
        if m in COLOR:
            a.cell(r, 1).font = F(size=9, bold=True, color=COLOR[m])
    lr = hr + len(rows_)
    a.conditional_formatting.add(f'I{hr + 1}:I{lr}', FormulaRule(formula=[f'AND(ISNUMBER(I{hr + 1}),I{hr + 1}>=0.5)'], font=Font(color=GOOD, bold=True)))
    a.conditional_formatting.add(f'I{hr + 1}:I{lr}', FormulaRule(formula=[f'AND(ISNUMBER(I{hr + 1}),I{hr + 1}<0.5)'], font=Font(color=BAD, bold=True)))
    a.cell(lr + 1, 1, 'HP left when you win = how comfortably you win; opponent HP left when you lose = how badly you lose. '
                      'Bigger is better in the first, smaller is better in the second.').font = F(italic=True, color=MUTED, size=8)
    st['cur'] = lr + 4

    a.freeze_panes = 'A4'
    a.sheet_view.showGridLines = False
    a.sheet_properties.tabColor = f['tab']


# ================================================================ chart data (hidden): one block per format
def build_chart_block(f, c0):
    """Each game becomes a line segment (previous ELO -> new ELO) in the column of its mode."""
    modes, tbl, maxg = f['modes'], f['table'], f['maxg']
    rows = 3 * maxg + 1
    K, P, X = L(c0), L(c0 + 1), L(c0 + 2)
    cnt = f'${L(c0 + 3 + len(modes) + 1)}$1'
    cdat.cell(1, c0, f'{f["label"]}: k'); cdat.cell(1, c0 + 1, 'pos'); cdat.cell(1, c0 + 2, 'x')
    for j, m in enumerate(modes):
        cdat.cell(1, c0 + 3 + j, m)
    cdat.cell(1, c0 + 3 + len(modes), 'games')
    cdat.cell(1, c0 + 3 + len(modes) + 1, f'=COUNT({tbl}[Game])')
    for r in range(2, rows + 1):
        cdat.cell(r, c0, f'=INT((ROW()-2)/3)+1')
        cdat.cell(r, c0 + 1, f'=MOD(ROW()-2,3)')
        cdat.cell(r, c0 + 2, f'=IF({K}{r}>{cnt},{cnt},IF({P}{r}=2,{K}{r},{K}{r}-1+{P}{r}))')
        for j, m in enumerate(modes):
            cdat.cell(r, c0 + 3 + j, (f'=IF({K}{r}>{cnt},NA(),IF(INDEX({tbl}[Mode],{K}{r})<>"{m}",NA(),'
                                      f'IF({P}{r}=0,INDEX({tbl}[ELO],{K}{r})-INDEX({tbl}[ELO Change],{K}{r}),IF({P}{r}=1,INDEX({tbl}[ELO],{K}{r}),'
                                      f'IF(AND({K}{r}<{cnt},INDEX({tbl}[Mode],MIN({K}{r}+1,{cnt}))="{m}"),INDEX({tbl}[ELO],{K}{r}),NA())))))'))
    xref = Reference(cdat, min_col=c0 + 2, min_row=2, max_row=rows)
    ch = ScatterChart(); ch.scatterStyle = 'lineMarker'
    for j, m in enumerate(modes):
        s_ = Series(Reference(cdat, min_col=c0 + 3 + j, min_row=2, max_row=rows), xref, title=m)
        s_.marker.symbol = 'none'; s_.marker.graphicalProperties = None
        s_.graphicalProperties.line.solidFill = COLOR[m]; s_.graphicalProperties.line.width = 19050
        s_.smooth = False
        ch.series.append(s_)
    style_chart(ch, f'{f["label"]}: rating (line colour = mode of each game)', 'Game #', 'ELO', '0')
    ch.display_blanks = 'gap'
    ch.x_axis.scaling.min = 0
    if not BLANK: ch.y_axis.scaling.min = f['ymin']   # starter version: Excel picks the range
    ch.visible_cells_only = False
    return ch, c0 + 3 + len(modes) + 3




def build_mode_charts(f, c0):
    """Running net ELO per mode: one line per mode, ending at the mode's total."""
    modes, tbl, maxg = f['modes'], f['table'], f['maxg']
    MODE, CHG, IDX, MNO = f'{tbl}[Mode]', f'{tbl}[ELO Change]', f'{tbl}[_Idx]', f'{tbl}[_ModeNo]'
    n_col = c0
    cdat.cell(1, n_col, f'{f["label"]}: n (game of the mode)')
    cnt_cells = {}
    col = c0 + 1
    blocks = {}
    for m in modes:
        blocks[m] = col
        cdat.cell(1, col, f'{m} x'); cdat.cell(1, col + 1, f'{m} running net'); cdat.cell(1, col + 2, f'{m} games')
        cdat.cell(2, col + 2, f'=COUNTIFS({MODE},"{m}")')
        cnt_cells[m] = f'${L(col + 2)}$2'
        col += 3
    rows = maxg + 2          # row 2 = n 0 (origin), row r = n r-2
    for r in range(2, rows + 1):
        cdat.cell(r, n_col, r - 2)
        N = f'${L(n_col)}{r}'
        for m in modes:
            bx, by = L(blocks[m]), L(blocks[m] + 1)
            cnt = cnt_cells[m]
            if r == 2:
                cdat.cell(r, blocks[m], 0); cdat.cell(r, blocks[m] + 1, 0)
            else:
                cdat.cell(r, blocks[m], f'=IF({N}>{cnt},NA(),_xlfn.MAXIFS({IDX},{MODE},"{m}",{MNO},{N}))')
                cdat.cell(r, blocks[m] + 1, f'=IF({N}>{cnt},NA(),{by}{r - 1}+INDEX({CHG},{bx}{r}))')
    ch = ScatterChart(); ch.scatterStyle = 'lineMarker'
    for m in modes:
        xc = blocks[m]
        s_ = Series(Reference(cdat, min_col=xc + 1, min_row=2, max_row=rows), Reference(cdat, min_col=xc, min_row=2, max_row=rows), title=m)
        s_.marker.symbol = 'none'; s_.marker.graphicalProperties = None; s_.smooth = False
        s_.graphicalProperties.line.solidFill = COLOR[m]; s_.graphicalProperties.line.width = 22225
        ch.series.append(s_)
    style_chart(ch, f'{f["label"]}: net ELO by mode (running total)', 'Game #', 'Net ELO', '+#,##0;-#,##0;0')
    ch.x_axis.scaling.min = 0
    ch.display_blanks = 'gap'
    ch.visible_cells_only = False
    return ch, col + 1


# ================================================================ Dashboard
d = dash
title_block(d, 'GeoLoggr', 'Overview of your duels and team duels. Every number is a live formula off the two logs; '
                                           'the full tests are on each Analysis tab. Settings are at the bottom.')
d.column_dimensions['A'].width = 30
for col in 'BCDEF':
    d.column_dimensions[col].width = 14
for col in 'GHIJKL':
    d.column_dimensions[col].width = 16
px = lambda w: int(w * 7 + 5)
LEFT_PX = px(30) + 5 * px(14); RIGHT_PX = 6 * px(16)
CHART_W_CM = round((min(LEFT_PX, RIGHT_PX) - 14) / 37.8, 1)

settings = [
    ('Starting duels ELO', '=IFERROR(INDEX(Duels[Rating],1)-INDEX(Duels[ELO Change],1),1000)', 'StartDuelsELO',
     'Duels rating before your first logged duel. Only used until a game has a Rating; filled in from the first game\'s Rating if there is one. Type a number to override.'),
    ('Starting team duels ELO', '=IFERROR(INDEX(TeamDuels[Rating],1)-INDEX(TeamDuels[ELO Change],1),1000)' if BLANK else team_start, 'StartTeamELO',
     'Team duels rating before your first logged team duel. Only used until a game has a Rating; filled in from the first game\'s Rating if there is one. Type a number to override.'),
    ('Significance level (α)', 0.05, 'Alpha', 'p-values are coloured green when below α divided by the number of rows tested in that table (Bonferroni correction), amber when below α only.'),
    ('Minimum games to test', 30, 'MinGames', 'Groups with fewer games are not tested ("Too few games").'),
    ('Recent window per mode (games)', 30, 'RecentN', 'Recent win % in the by-mode tables uses your last N games of each mode.'),
    ('New session after a break of (min)', 60, 'GapMinutes', 'Only used when Time is filled in. A new date always starts a new session.'),
    ('Close match = winner ends with at most (HP)', 1500, 'CloseHP', 'Used by the "How close the match was" tables. Duels start at 6,000 HP.'),
]

# KPI tiles: one band per format
KPI_COLS = 'BCDEFGH'
row = 4
for f in FORMATS:
    GAME, ELO, WIN, SESS, PLAYED, IDX, CHG, G = f['GAME'], f['ELO'], f['WIN'], f['SESS'], f['PLAYED'], f['IDX'], f['CHG'], f['G']
    TOT = f['total']
    last_idx = f'MAX({GAME})'
    lab = d.cell(row + 1, 1, f['label']); lab.font = F(True, 'FFFFFF', 13); lab.fill = PatternFill('solid', fgColor=f['tab']); lab.alignment = CENTER
    d.cell(row, 1).fill = PatternFill('solid', fgColor=f['tab']); d.cell(row + 2, 1).fill = PatternFill('solid', fgColor=f['tab'])
    d.cell(row + 2, 1, f'=HYPERLINK("#\'{f["log"]}\'!B"&({HR + 1}+ROWS({f["table"]}[Date])),"➕ Log a game")').font = F(color='FFFFFF', size=9, underline='single')
    d.cell(row + 2, 1).alignment = CENTER
    kpis = [
        ('Current ELO', f'=IF({TOT}=0,"–",INDEX({ELO},MATCH({last_idx},{GAME},0)))', '0', f'=IF({TOT}=0,"","Peak "&MAX({ELO}))'),
        ('Games', f'={TOT}', '#,##0', f'=IF({TOT}=0,"",MAX({SESS})&" sessions")'),
        ('Win %', f'=IFERROR(SUM({WIN})/{TOT},"–")', '0.0%', f'=IF({TOT}=0,"",SUM({WIN})&"–"&({TOT}-SUM({WIN})))'),
        ('Current streak', (f'=IF({TOT}=0,"–",INDEX({G("Result")},MATCH({last_idx},{GAME},0))&({last_idx}-'
                            f'_xlfn.MAXIFS({IDX},{WIN},"<>"&INDEX({WIN},MATCH({last_idx},{GAME},0)),{IDX},"<"&{last_idx})))'), 'General', '=""'),
        ('Last played', f'=IF({TOT}=0,"–",TODAY()-MAX({PLAYED}))', '0', f'=IF({TOT}=0,"",IF(TODAY()-MAX({PLAYED})=0,"today","days ago"))'),
        ('Last 50 games', f'=IF({TOT}=0,"–",COUNTIFS({GAME},">"&({last_idx}-50),{WIN},1)/MIN(50,{TOT}))', '0%',
         f'=IF({TOT}=0,"",TEXT(SUMIFS({CHG},{GAME},">"&({last_idx}-50)),"+0;-0;0")&" ELO")'),
        ('Your level', f'=IFERROR(IF(ISNUMBER(Level{f["key"].title()}),Level{f["key"].title()},"–"),"–")', '0',
         f'=IFERROR(IF(ISNUMBER(Level{f["key"].title()}),IF(INDEX({ELO},MATCH({last_idx},{GAME},0))<Level{f["key"].title()},'
         f'TEXT(Level{f["key"].title()}-INDEX({ELO},MATCH({last_idx},{GAME},0)),"0")&" below: room to climb",'
         f'TEXT(INDEX({ELO},MATCH({last_idx},{GAME},0))-Level{f["key"].title()},"0")&" above"),"Needs 100+ games"),"")'),
    ]
    for i, (lab_, form, fmt, sub) in enumerate(kpis):
        col = KPI_COLS[i]
        for rr in (row, row + 1, row + 2):
            d[f'{col}{rr}'].fill = BAND
        c = d[f'{col}{row}']; c.value = lab_; c.font = F(color=MUTED, size=9); c.alignment = CENTER
        v = d[f'{col}{row + 1}']; v.value = form; v.font = F(True, NAVY, 18); v.number_format = fmt; v.alignment = CENTER
        s = d[f'{col}{row + 2}']; s.value = sub; s.font = F(color=MUTED, size=8); s.alignment = Alignment(horizontal='center', wrap_text=True)
    d.row_dimensions[row + 1].height = 30; d.row_dimensions[row + 2].height = 22
    v = row + 1
    d.conditional_formatting.add(f'E{v}', FormulaRule(formula=[f'LEFT(E{v},1)="W"'], font=Font(color=GOOD, bold=True)))
    d.conditional_formatting.add(f'E{v}', FormulaRule(formula=[f'LEFT(E{v},1)="L"'], font=Font(color=BAD, bold=True)))
    d.conditional_formatting.add(f'F{v}', FormulaRule(formula=[f'AND(ISNUMBER(F{v}),F{v}>=8)'], font=Font(color=BAD, bold=True)))
    d.conditional_formatting.add(f'G{v}', FormulaRule(formula=[f'AND(ISNUMBER(G{v}),ISNUMBER(D{v}),G{v}>D{v})'], font=Font(color=GOOD, bold=True)))
    d.conditional_formatting.add(f'G{v}', FormulaRule(formula=[f'AND(ISNUMBER(G{v}),ISNUMBER(D{v}),G{v}<D{v})'], font=Font(color=BAD, bold=True)))
    d.conditional_formatting.add(f'G{v + 1}', FormulaRule(formula=[f'LEFT(G{v + 1},1)="+"'], font=Font(color=GOOD)))
    d.conditional_formatting.add(f'G{v + 1}', FormulaRule(formula=[f'LEFT(G{v + 1},1)="-"'], font=Font(color=BAD)))
    row += 4

# charts: one column per format (Duels left, Team Duels right), three rows
CH = row + 1
d.cell(CH, 1, 'Charts').font = F(True, NAVY, 13)
LEFT_COL, RIGHT_COL = 'A', 'G'
c0 = 1
CHART_ROWS = 20
for f, anc in zip(FORMATS, (LEFT_COL, RIGHT_COL)):
    rating, c0 = build_chart_block(f, c0)
    running_, c0 = build_mode_charts(f, c0)
    for k, ch in enumerate((rating, running_)):
        ch.width, ch.height = CHART_W_CM, 9.2
        d.add_chart(ch, f'{anc}{CH + 2 + k * CHART_ROWS}')
cdat['A1'].comment = Comment('Helper data for the Dashboard charts. #N/A cells are deliberate gaps.', 'Tracker')

# by-mode tables side by side (Duels B-F, Team Duels H-K), shared row labels in A
BM = CH + 2 + 2 * CHART_ROWS + 1
mrows = ['Games', 'Win %', 'Net ELO', 'ELO per game', 'Avg gain on a win', 'Avg loss on a loss', 'Break-even win %',
         'Edge (win % − break-even)', 'p-value: edge is real', 'Recent win % (last N of the mode)', 'Recent ELO (last N of the mode)']
MR = {n: BM + 3 + i for i, n in enumerate(mrows)}
d.cell(BM, 1, 'By mode: where your ELO comes from').font = F(True, NAVY, 13)
fm = {'Win %': '0.0%', 'Net ELO': '+#,##0;-#,##0;0', 'ELO per game': '+0.00;-0.00;0.00', 'Avg gain on a win': '+0.0',
      'Avg loss on a loss': '+0.0;-0.0', 'Break-even win %': '0.0%', 'Edge (win % − break-even)': '+0.0%;-0.0%;0.0%',
      'p-value: edge is real': '0.000', 'Recent win % (last N of the mode)': '0.0%', 'Recent ELO (last N of the mode)': '+0;-0;0'}
start_cols = {'duel': 2, 'team': 7}
for f in FORMATS:
    MODE, WIN, CHG, GAME, MNO = f['MODE'], f['WIN'], f['CHG'], f['GAME'], f['MNO']
    sc0 = start_cols[f['key']]
    cols_ = f['modes'] + ['All']
    span = f'{L(sc0)}{BM + 1}:{L(sc0 + len(cols_) - 1)}{BM + 1}'
    d.merge_cells(span)
    t = d.cell(BM + 1, sc0, f['label']); t.font = F(True, 'FFFFFF', 10); t.fill = PatternFill('solid', fgColor=f['tab']); t.alignment = CENTER
    header_row(d, BM + 2, cols_, start_col=sc0, fills={m: PatternFill('solid', fgColor=COLOR[m]) for m in f['modes']})
    d.cell(BM + 2, sc0).alignment = CENTER
    for j, m in enumerate(cols_):
        col = L(sc0 + j)
        crit = f'{MODE},"{m}"' if m != 'All' else f['ALL']
        g = f'{col}{MR["Games"]}'
        rec = f',{MNO},">"&(COUNTIFS({MODE},"{m}")-RecentN)' if m != 'All' else f',{GAME},">"&(MAX({GAME})-RecentN)'
        form = {
            'Games': f'=COUNTIFS({crit})',
            'Win %': f'=IFERROR(COUNTIFS({crit},{WIN},1)/{g},"–")',
            'Net ELO': f'=SUMIFS({CHG},{crit})',
            'ELO per game': f'=IFERROR({col}{MR["Net ELO"]}/{g},"–")',
            'Avg gain on a win': f'=IFERROR(AVERAGEIFS({CHG},{crit},{CHG},">0"),"–")',
            'Avg loss on a loss': f'=IFERROR(AVERAGEIFS({CHG},{crit},{CHG},"<0"),"–")',
            'Break-even win %': f'=IFERROR(-{col}{MR["Avg loss on a loss"]}/({col}{MR["Avg gain on a win"]}-{col}{MR["Avg loss on a loss"]}),"–")',
            'Edge (win % − break-even)': f'=IFERROR({col}{MR["Win %"]}-{col}{MR["Break-even win %"]},"–")',
            'p-value: edge is real': (f'=IF({g}<MinGames,"Too few",IFERROR(2*(1-NORMSDIST(ABS({col}{MR["Edge (win % − break-even)"]})/'
                                      f'SQRT({col}{MR["Break-even win %"]}*(1-{col}{MR["Break-even win %"]})/{g}))),"–"))'),
            'Recent win % (last N of the mode)': f'=IFERROR(COUNTIFS({crit}{rec},{WIN},1)/COUNTIFS({crit}{rec}),"–")',
            'Recent ELO (last N of the mode)': f'=SUMIFS({CHG},{crit}{rec})',
        }
        for n, f_ in form.items():
            c = d[f'{col}{MR[n]}']; c.value = f_
            c.font = F(bold=(m == 'All')); c.alignment = CENTER; c.border = UNDER; c.number_format = fm.get(n, '0')
    if f['key'] == 'team':
        name('TotalTeam', f'Dashboard!${L(sc0 + len(cols_) - 1)}${MR["Games"]}')
    else:
        name('TotalDuels', f'Dashboard!${L(sc0 + len(cols_) - 1)}${MR["Games"]}')
    last_col = L(sc0 + len(cols_) - 1); first_col = L(sc0); last_mode_col = L(sc0 + len(cols_) - 2)
    rw, rr = MR['Recent win % (last N of the mode)'], MR['Win %']
    d.conditional_formatting.add(f'{first_col}{rw}:{last_col}{rw}', FormulaRule(formula=[f'AND(ISNUMBER({first_col}{rw}),ISNUMBER({first_col}${rr}),{first_col}{rw}>{first_col}${rr})'], font=Font(color=GOOD)))
    d.conditional_formatting.add(f'{first_col}{rw}:{last_col}{rw}', FormulaRule(formula=[f'AND(ISNUMBER({first_col}{rw}),ISNUMBER({first_col}${rr}),{first_col}{rw}<{first_col}${rr})'], font=Font(color=BAD)))
    for r in [MR['Net ELO'], MR['ELO per game'], MR['Edge (win % − break-even)'], MR['Recent ELO (last N of the mode)']]:
        d.conditional_formatting.add(f'{first_col}{r}:{last_col}{r}', FormulaRule(formula=[f'AND(ISNUMBER({first_col}{r}),{first_col}{r}>0)'], font=Font(color=GOOD)))
        d.conditional_formatting.add(f'{first_col}{r}:{last_col}{r}', FormulaRule(formula=[f'AND(ISNUMBER({first_col}{r}),{first_col}{r}<0)'], font=Font(color=BAD)))
    r = MR['p-value: edge is real']
    k_ = f'MAX(1,COUNT(${first_col}${r}:${last_mode_col}${r}))'
    d.conditional_formatting.add(f'{first_col}{r}:{last_mode_col}{r}', FormulaRule(formula=[f'AND(ISNUMBER({first_col}{r}),{first_col}{r}<Alpha/{k_})'], fill=SIG_FILL, font=SIG_FONT, stopIfTrue=True))
    d.conditional_formatting.add(f'{first_col}{r}:{last_mode_col}{r}', FormulaRule(formula=[f'AND(ISNUMBER({first_col}{r}),{first_col}{r}<Alpha)'], fill=BOR_FILL, font=BOR_FONT))
for n, r in MR.items():
    d.cell(r, 1, n).font = F(size=9); d.cell(r, 1).border = UNDER
d.cell(MR['p-value: edge is real'], 1).comment = Comment('Tests whether the mode\'s win % is really different from its break-even win %. Below α means a real edge or leak.', 'Tracker')
d.cell(MR['Break-even win %'], 1).comment = Comment('The win rate that keeps ELO flat in that mode, given your average gain and loss.', 'Tracker')
d.cell(MR['Recent ELO (last N of the mode)'] + 1, 1,
       'Edge p-value: chance the gap between win % and break-even is luck. Green = significant, amber = borderline.').font = F(italic=True, color=MUTED, size=8)

top = MR['Recent ELO (last N of the mode)'] + 4
d.cell(top, 1, 'Settings').font = F(True, NAVY, 13)
for k, (lab, val, nm, note) in enumerate(settings):
    r = top + 1 + k
    d.cell(r, 1, lab).font = F(size=9); d.cell(r, 1).border = UNDER; d.cell(r, 1).alignment = WRAP
    c = d.cell(r, 2, val); c.font = F(True, '0000FF'); c.fill = INPUT; c.border = BOX; c.alignment = CENTER
    c.number_format = '0.00' if nm == 'Alpha' else '0'
    c.comment = Comment(note, 'Tracker')
    name(nm, f'Dashboard!$B${r}')
    d.row_dimensions[r].height = 24
d.cell(top + 1 + len(settings), 1, 'Yellow cells are the only ones to edit on this tab. Hover a cell for what it does.').font = F(italic=True, color=MUTED, size=8)
d.freeze_panes = 'A3'
d.sheet_view.showGridLines = False
d.sheet_properties.tabColor = NAVY

for f in FORMATS:
    build_analysis(f)

for ws in wb.worksheets:
    ws.page_setup.orientation = 'landscape'; ws.page_setup.fitToWidth = 1; ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
wb._named_styles['Normal'].font = Font(name=FONT, size=10)
wb.properties.title = 'GeoLoggr'
wb.calculation = CalcProperties(fullCalcOnLoad=True)
wb.active = 0
wb.save(OUT)

# tell Excel to treat #N/A as a gap in the rating charts
NA_EXT = ('<c:extLst><c:ext uri="{56B9EC1D-385E-4148-901F-78D8002777C0}" '
          'xmlns:c16r3="http://schemas.microsoft.com/office/drawing/2017/03/chart">'
          '<c16r3:dataDisplayOptions16><c16r3:dispNaAsBlank val="1"/></c16r3:dataDisplayOptions16></c:ext></c:extLst>')
tmp = OUT + '.tmp'
with zipfile.ZipFile(OUT) as zin, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
    patched = 0
    for item in zin.infolist():
        data = zin.read(item.filename)
        if item.filename.startswith('xl/charts/') and b"'Chart Data'!" in data:
            txt = data.decode('utf8')
            if '</c:chart>' in txt:
                i = txt.index('</c:chart>'); ext = NA_EXT
            else:
                i = txt.index('</chart>'); ext = NA_EXT.replace('<c:', '<').replace('</c:', '</')
            txt = txt[:i] + ext + txt[i:]
            data = txt.encode('utf8'); patched += 1
        zout.writestr(item, data)
shutil.move(tmp, OUT)
print('patched charts', patched, '| saved', OUT, '| sheets', wb.sheetnames)
