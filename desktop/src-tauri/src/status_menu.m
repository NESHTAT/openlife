#import <AppKit/AppKit.h>

typedef int (*OLAction)(int);

@interface OLStatusMenu : NSObject <NSMenuDelegate, NSPopoverDelegate>
@property(nonatomic, strong) NSStatusItem *item;
@property(nonatomic, strong) NSMenu *commands;
@property(nonatomic, strong) NSPopover *panel;
@property(nonatomic, strong) NSDictionary *summary;
@property(nonatomic, strong) NSTextField *subtitle;
@property(nonatomic, copy) NSString *status;
@property(nonatomic, weak) NSWindow *mini;
@property(nonatomic, strong) NSMenuItem *launch;
@property(nonatomic) OLAction action;
@property(nonatomic) int mode;
@end

static OLStatusMenu *controller;

void ol_anchor_mini(void *handle) {
    NSWindow *window = (__bridge NSWindow *)handle;
    NSStatusBarButton *button = controller.item.button;
    NSWindow *bar = button.window;
    NSScreen *screen = bar.screen ?: NSScreen.mainScreen;
    if (!screen) return;

    // Both frames are in AppKit screen points, including on mixed-scale displays.
    NSRect area = screen.visibleFrame;
    NSRect frame = window.frame;
    CGFloat center = NSMaxX(area) - NSWidth(frame) / 2 - 8;
    CGFloat top = NSMaxY(area);
    if (bar && NSIntersectsRect(bar.frame, screen.frame)) {
        // The timer extends to the right of the glyph during recording.
        NSRect image = [button.cell imageRectForBounds:button.bounds];
        if (NSIsEmptyRect(image)) image = button.bounds;
        NSRect icon = [bar convertRectToScreen:[button convertRect:image toView:nil]];
        center = NSMidX(icon);
        top = MIN(top, NSMinY(bar.frame));
    }
    CGFloat left = MIN(round(center - NSWidth(frame) / 2), NSMaxX(area) - NSWidth(frame) - 8);
    NSPoint origin = NSMakePoint(MAX(NSMinX(area) + 8, left), top - 4);
    if (NSMinX(frame) != origin.x || NSMaxY(frame) != origin.y) {
        [window setFrameTopLeftPoint:origin];
    }
}

// Keep the titled window's native corners and shadow in Mini.
void ol_mini_frame(void *handle, int mini) {
    NSWindow *window = (__bridge NSWindow *)handle;
    controller.mini = mini ? window : nil;
    window.titleVisibility = mini ? NSWindowTitleHidden : NSWindowTitleVisible;
    window.titlebarAppearsTransparent = mini;
    if (mini) window.styleMask |= NSWindowStyleMaskFullSizeContentView;
    else window.styleMask &= ~NSWindowStyleMaskFullSizeContentView;
    for (NSWindowButton button = NSWindowCloseButton; button <= NSWindowZoomButton; button++) {
        [window standardWindowButton:button].hidden = mini;
    }
}

static NSImage *symbol(NSString *name) {
    if (@available(macOS 11.0, *)) {
        return [NSImage imageWithSystemSymbolName:name accessibilityDescription:nil];
    }
    return nil;
}

@interface OLPanelView : NSView
@end
@implementation OLPanelView
- (BOOL)isFlipped { return YES; }
- (void)drawRect:(NSRect)dirty {
    [NSColor.windowBackgroundColor setFill];
    NSRectFill(self.bounds);
}
@end

// Keep each tile a single keyboard and VoiceOver target.
@interface OLTile : NSButton
@property(nonatomic) CGFloat radius;
@property(nonatomic) BOOL logo;
@property(nonatomic) BOOL conversation;
@end
@implementation OLTile
- (BOOL)isFlipped { return YES; }
- (NSView *)hitTest:(NSPoint)point { return [super hitTest:point] ? self : nil; }
- (void)drawRect:(NSRect)dirty {
    if (self.radius || self.highlighted) {
        [[NSColor.labelColor colorWithAlphaComponent:self.highlighted ? .14 : .055] setFill];
        [[NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:self.radius yRadius:self.radius] fill];
    }
    if (self.logo) {
        CGFloat heights[] = {9,22,34,16,27,9};
        [NSColor.labelColor setFill];
        for (int i=0;i<6;i++) {
            NSRect bar = NSMakeRect(11+6*i,28-heights[i]/2,4,heights[i]);
            [[NSBezierPath bezierPathWithRoundedRect:bar xRadius:2 yRadius:2] fill];
        }
    }
    if (self.conversation) {
        [[NSColor.systemBlueColor colorWithAlphaComponent:.12] setFill];
        [[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(0,9,30,30)] fill];
    }
}
@end

static NSTextField *label(NSView *parent, NSString *text, NSRect frame, CGFloat size, NSFontWeight weight) {
    NSTextField *field = [NSTextField labelWithString:text];
    field.font = [NSFont systemFontOfSize:size weight:weight];
    field.frame = frame;
    field.lineBreakMode = NSLineBreakByTruncatingTail;
    field.maximumNumberOfLines = 1;
    [parent addSubview:field];
    return field;
}

static void glyph(NSView *parent, NSImage *image, NSRect frame, NSColor *color) {
    NSImageView *view = [NSImageView imageViewWithImage:image];
    view.imageScaling = NSImageScaleProportionallyUpOrDown;
    view.frame = frame;
    view.contentTintColor = color;
    [parent addSubview:view];
}

@implementation OLStatusMenu
- (OLTile *)tile:(NSView *)parent name:(NSString *)name tag:(NSInteger)tag frame:(NSRect)frame radius:(CGFloat)radius {
    OLTile *button = [[OLTile alloc] initWithFrame:frame];
    button.bordered = NO;
    button.title = @"";
    button.radius = radius;
    button.tag = tag;
    button.target = self;
    button.action = @selector(selectItem:);
    [button setAccessibilityLabel:name];
    [parent addSubview:button];
    return button;
}

- (BOOL)recent {
    return ![NSUserDefaults.standardUserDefaults boolForKey:@"OpenLifeHideRecent"];
}

- (void)render {
    NSDictionary *counts = self.summary[@"counts"];
    NSArray *rows = self.summary[@"rows"];
    BOOL recent = self.recent;
    CGFloat y = 257;
    CGFloat listHeight = recent ? MAX(1, MIN(3, rows.count)) * 48 : 0;
    NSSize size = NSMakeSize(360, y + listHeight + 108);
    OLPanelView *root = [[OLPanelView alloc] initWithFrame:(NSRect){NSZeroPoint,size}];
    OLTile *logo = [self tile:root name:@"Mini OpenLife" tag:1 frame:NSMakeRect(16,16,56,56) radius:16];
    logo.logo = YES;
    label(root,@"OpenLife",NSMakeRect(84,23,215,25),19,NSFontWeightBold);
    self.subtitle = label(root,self.mode ? self.status : self.summary[@"message"] ?: @"Сводка разговоров",NSMakeRect(84,50,222,19),12,NSFontWeightRegular);
    self.subtitle.textColor = NSColor.secondaryLabelColor;
    OLTile *settings = [self tile:root name:@"Настройки" tag:4 frame:NSMakeRect(311,26,34,36) radius:0];
    glyph(settings,symbol(@"gearshape"),NSMakeRect(8,9,18,18),NSColor.labelColor);
    NSArray *names = @[@"Разговоры",@"Избранное",@"Сегодня",@"Активные задачи"];
    NSArray *keys = @[@"total",@"favorites",@"today",@"tasks"];
    NSArray *icons = @[@"waveform",@"star.fill",@"calendar",@"checklist"];
    NSArray *colors = @[NSColor.systemBlueColor,NSColor.systemOrangeColor,NSColor.systemPurpleColor,NSColor.systemTealColor];
    for (int i=0; i<4; i++) {
        NSString *number = [counts[keys[i]] stringValue] ?: @"—";
        NSString *title = [NSString stringWithFormat:@"%@: %@",names[i],number];
        OLTile *card = [self tile:root name:title tag:14+i frame:NSMakeRect(16+168*(i%2),85+73*(i/2),160,65) radius:12];
        glyph(card,symbol(icons[i]),NSMakeRect(13,13,19,19),colors[i]);
        label(card,number,NSMakeRect(37,8,111,28),21,NSFontWeightSemibold).alignment = NSTextAlignmentRight;
        label(card,names[i],NSMakeRect(12,40,141,19),12,NSFontWeightMedium);
    }
    label(root,@"Последние разговоры",NSMakeRect(16,238,270,19),13,NSFontWeightBold);
    NSSwitch *toggle = [[NSSwitch alloc] initWithFrame:NSMakeRect(298,234,46,26)];
    toggle.state = recent ? NSControlStateValueOn : NSControlStateValueOff;
    [toggle setAccessibilityLabel:@"Показывать последние разговоры"];
    toggle.target = self;
    toggle.action = @selector(toggleRecent:);
    [root addSubview:toggle];
    y += 6;
    if (recent && !rows.count) {
        NSString *message = self.summary[@"message"] ? @"Нет доступных разговоров" : (counts ? @"Разговоров пока нет" : @"Загрузка…");
        label(root,message,NSMakeRect(16,y+14,325,20),13,NSFontWeightRegular).textColor = NSColor.secondaryLabelColor;
    }
    for (NSUInteger i=0; recent && i<MIN(3,rows.count); i++) {
        NSDictionary *row = rows[i];
        OLTile *line = [self tile:root name:row[@"title"] tag:20+i frame:NSMakeRect(16,y+48*i,328,48) radius:0];
        line.conversation = YES;
        glyph(line,symbol(@"waveform"),NSMakeRect(6,15,18,18),NSColor.labelColor);
        label(line,row[@"title"],NSMakeRect(40,5,285,19),13,NSFontWeightMedium);
        label(line,row[@"subtitle"],NSMakeRect(40,24,285,19),13,NSFontWeightRegular).textColor = NSColor.secondaryLabelColor;
    }
    y += listHeight + 7;
    NSArray *actions = @[@"Диктофон",@"Mini",@"Спросить AI"];
    int tags[] = {3,1,18};
    for (int i=0; i<3; i++) {
        CGFloat width = i==1 ? 66 : 123;
        OLTile *pill = [self tile:root name:actions[i] tag:tags[i] frame:NSMakeRect(i==0?16:i==1?147:221,y,width,36) radius:18];
        if (!i) glyph(pill,symbol(@"mic"),NSMakeRect(15,10,16,16),NSColor.labelColor);
        label(pill,actions[i],NSMakeRect(i?0:18,9,width-(i?0:18),19),13,NSFontWeightRegular).alignment = NSTextAlignmentCenter;
    }
    NSBox *divider = [[NSBox alloc] initWithFrame:NSMakeRect(16,y+48,328,1)];
    divider.boxType = NSBoxSeparator;
    [root addSubview:divider];
    for (int i=0; i<2; i++) {
        NSString *name = i ? @"Завершить" : @"Открыть OpenLife";
        OLTile *link = [self tile:root name:name tag:i?8:2 frame:NSMakeRect(i?204:16,y+53,140,34) radius:0];
        NSTextField *text = label(link,name,NSMakeRect(0,8,140,19),12,NSFontWeightRegular);
        text.alignment = i ? NSTextAlignmentRight : NSTextAlignmentLeft;
        text.textColor = NSColor.secondaryLabelColor;
    }
    NSView *container = self.panel.contentViewController.view;
    container.subviews = @[root];
    self.panel.contentSize = size;
    root.frame = (NSRect){NSZeroPoint,size};
}

- (void)refresh {
    self.summary = nil;
    [self render];
    self.action(self.recent ? 13 : 12);
}

- (void)toggleRecent:(NSSwitch *)sender {
    [NSUserDefaults.standardUserDefaults setBool:sender.state == NSControlStateValueOff forKey:@"OpenLifeHideRecent"];
    [self refresh];
}

- (void)popoverDidClose:(NSNotification *)notification {
    self.summary = nil;
    self.panel.contentViewController.view.subviews = @[];
}

- (void)click:(NSStatusBarButton *)button {
    NSEvent *event = NSApp.currentEvent;
    if (event.type == NSEventTypeRightMouseUp || (event.modifierFlags & NSEventModifierFlagControl)) {
        [self.panel close];
        [self.commands popUpMenuPositioningItem:nil atLocation:NSMakePoint(0,NSMinY(button.bounds)) inView:button];
    } else if (self.panel.shown) {
        [self.panel close];
    } else {
        [self refresh];
        [self.panel showRelativeToRect:button.bounds ofView:button preferredEdge:NSRectEdgeMinY];
    }
}
- (void)barChanged:(NSNotification *)notification {
    if (self.mini && notification.object == self.item.button.window) {
        ol_anchor_mini((__bridge void *)self.mini);
    }
}

- (void)selectItem:(id)sender {
    [self.panel close];
    self.action((int)[sender tag]);
}

- (void)add:(NSString *)title icon:(NSString *)icon tag:(NSInteger)tag {
    NSMenuItem *row = [[NSMenuItem alloc] initWithTitle:title action:@selector(selectItem:) keyEquivalent:@""];
    row.target = self;
    row.image = symbol(icon);
#if __MAC_OS_X_VERSION_MAX_ALLOWED >= 270000
    if (@available(macOS 27.0, *)) {
        row.preferredImageVisibility = NSMenuItemImageVisibilityVisible;
    }
#endif
    row.tag = tag;
    [self.commands addItem:row];
}

- (void)menuWillOpen:(NSMenu *)menu {
    int enabled = self.action(9);
    self.launch.enabled = enabled >= 0;
    self.launch.state = enabled == 1 ? NSControlStateValueOn : NSControlStateValueOff;
    self.launch.title = enabled < 0 ? @"Автозапуск недоступен" : @"Запускать при входе";
}

- (void)toggleLaunch:(NSMenuItem *)sender {
    BOOL enable = sender.state != NSControlStateValueOn;
    if (self.action(enable ? 10 : 11) != enable) {
        NSBeep();
        return;
    }
    sender.state = enable ? NSControlStateValueOn : NSControlStateValueOff;
}

- (void)install:(NSImage *)image {
    self.item = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    image.size = NSMakeSize(20, 20);
    image.template = YES;
    self.item.button.image = image;
    self.item.button.imagePosition = NSImageLeading;
    self.item.button.toolTip = @"OpenLife";
    for (NSNotificationName name in @[NSWindowDidMoveNotification, NSWindowDidResizeNotification]) {
        [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(barChanged:)
                                                  name:name object:self.item.button.window];
    }
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"OpenLife"];
    menu.autoenablesItems = NO;
    menu.delegate = self;
    self.commands = menu;
    self.panel = [NSPopover new];
    self.panel.behavior = NSPopoverBehaviorTransient;
    self.panel.delegate = self;
    self.panel.contentViewController = [NSViewController new];
    self.panel.contentViewController.view = [OLPanelView new];
    self.item.button.target = self;
    self.item.button.action = @selector(click:);
    [self.item.button sendActionOn:NSEventMaskLeftMouseUp | NSEventMaskRightMouseUp];

    [self add:@"Открыть OpenLife" icon:@"rectangle.split.2x1" tag:2];
    [self add:@"Mini OpenLife" icon:@"pip" tag:1];
    [menu itemWithTag:1].keyEquivalent = @" ";
    [menu itemWithTag:1].keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagShift;
    [menu addItem:NSMenuItem.separatorItem];
    [self add:@"Открыть диктофон" icon:@"mic" tag:3];
    [self add:@"Приостановить запись" icon:@"pause.circle" tag:6];
    [self add:@"Добавить метку" icon:@"bookmark" tag:7];
    [self add:@"Завершить запись" icon:@"stop.circle" tag:5];
    [menu addItem:NSMenuItem.separatorItem];
    [self add:@"Настройки…" icon:@"gearshape" tag:4];
    [menu itemWithTag:4].keyEquivalent = @",";
    [self add:@"Запускать при входе" icon:@"arrow.right.to.line" tag:9];
    self.launch = [menu itemWithTag:9];
    self.launch.action = @selector(toggleLaunch:);
    [menu addItem:NSMenuItem.separatorItem];
    [self add:@"Завершить OpenLife" icon:@"power" tag:8];
    [menu itemWithTag:8].keyEquivalent = @"q";
}
@end

void ol_menu_update(int mode, const char *status, const char *title) {
    NSMenu *menu = controller.commands;
    controller.status = [NSString stringWithUTF8String:status];
    controller.subtitle.stringValue = mode ? controller.status : controller.summary[@"message"] ?: @"Сводка разговоров";
    controller.item.button.title = [NSString stringWithUTF8String:title];
    controller.item.button.toolTip = [@"OpenLife · " stringByAppendingString:[NSString stringWithUTF8String:status]];
    if (controller.mode == mode) return;
    controller.mode = mode;
    BOOL active = mode == 1 || mode == 2;
    [menu itemWithTag:3].hidden = active;
    [menu itemWithTag:3].title = mode == 3 ? @"Открыть запись" : @"Открыть диктофон";
    [menu itemWithTag:5].hidden = !active;
    [menu itemWithTag:7].hidden = mode != 1;
    NSMenuItem *toggle = [menu itemWithTag:6];
    toggle.hidden = !active;
    if (active) {
        toggle.title = mode == 2 ? @"Продолжить запись" : @"Приостановить запись";
        toggle.image = symbol(mode == 2 ? @"play.circle" : @"pause.circle");
    }
}

void ol_panel_update(const unsigned char *data, size_t size) {
    if (!controller.panel.shown || size > 32768) return;
    NSDictionary *value = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:data length:size]
                                                         options:0 error:nil];
    if (![value isKindOfClass:NSDictionary.class]) return;
    if (value[@"clear"]) {
        [controller.panel close];
        return;
    }
    if ([value[@"message"] isKindOfClass:NSString.class]) {
        controller.summary = @{@"message":value[@"message"]};
    } else {
        if (![value[@"counts"] isKindOfClass:NSDictionary.class] || ![value[@"rows"] isKindOfClass:NSArray.class]) return;
        for (NSString *key in @[@"total",@"favorites",@"today",@"tasks"]) {
            if (![value[@"counts"][key] isKindOfClass:NSNumber.class]) return;
        }
        for (NSDictionary *row in value[@"rows"]) {
            if (![row isKindOfClass:NSDictionary.class] || ![row[@"title"] isKindOfClass:NSString.class] ||
                ![row[@"subtitle"] isKindOfClass:NSString.class]) return;
        }
        controller.summary = value;
    }
    [controller render];
}

void ol_menu_install(const unsigned char *icon, size_t size, OLAction action) {
    controller = [OLStatusMenu new];
    controller.mode = -1;
    controller.action = action;
    [controller install:[[NSImage alloc] initWithData:[NSData dataWithBytes:icon length:size]]];
    ol_menu_update(0, "Готов к записи", "");
}
