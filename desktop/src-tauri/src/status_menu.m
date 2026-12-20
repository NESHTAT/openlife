#import <AppKit/AppKit.h>

typedef int (*OLAction)(int);

@interface OLStatusMenu : NSObject <NSMenuDelegate>
@property(nonatomic, strong) NSStatusItem *item;
@property(nonatomic, strong) NSTextField *status;
@property(nonatomic, strong) NSImageView *wave;
@property(nonatomic, strong) NSSwitch *launch;
@property(nonatomic, strong) NSTextField *launchLabel;
@property(nonatomic) OLAction action;
@property(nonatomic) int mode;
@end

static OLStatusMenu *controller;

static NSTextField *label(NSString *text, NSRect bounds, NSFont *font, NSColor *color) {
    NSTextField *field = [NSTextField labelWithString:text];
    field.frame = bounds;
    field.font = font;
    field.textColor = color;
    return field;
}

static NSImage *symbol(NSString *name) {
    if (@available(macOS 11.0, *)) {
        return [NSImage imageWithSystemSymbolName:name accessibilityDescription:nil];
    }
    return nil;
}

@implementation OLStatusMenu
- (void)selectItem:(NSMenuItem *)sender {
    self.action((int)sender.tag);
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
    [self.item.menu addItem:row];
}

- (void)menuWillOpen:(NSMenu *)menu {
    int enabled = self.action(9);
    self.launch.enabled = enabled >= 0;
    self.launch.state = enabled == 1 ? NSControlStateValueOn : NSControlStateValueOff;
    self.launchLabel.stringValue = enabled < 0 ? @"Автозапуск недоступен" : @"Запускать при входе";
}

- (void)toggleLaunch:(NSSwitch *)sender {
    BOOL enabled = sender.state == NSControlStateValueOn;
    if (self.action(enabled ? 10 : 11) != enabled) {
        sender.state = enabled ? NSControlStateValueOff : NSControlStateValueOn;
        self.launchLabel.stringValue = @"Ошибка автозапуска";
        NSBeep();
    }
}

- (void)install:(NSImage *)image {
    self.item = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    image.size = NSMakeSize(20, 20);
    image.template = YES;
    self.item.button.image = image;
    self.item.button.imagePosition = NSImageLeading;
    self.item.button.toolTip = @"OpenLife";
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"OpenLife"];
    menu.autoenablesItems = NO;
    menu.delegate = self;
    menu.minimumWidth = 272;
    self.item.menu = menu;

    NSView *header = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 272, 54)];
    self.wave = [[NSImageView alloc] initWithFrame:NSMakeRect(15, 11, 32, 32)];
    self.wave.image = image;
    self.wave.imageScaling = NSImageScaleProportionallyUpOrDown;
    [header addSubview:self.wave];
    [header addSubview:label(@"OpenLife", NSMakeRect(57, 26, 200, 19),
                             [NSFont boldSystemFontOfSize:14], NSColor.labelColor)];
    self.status = label(@"Готов к записи", NSMakeRect(57, 8, 205, 17),
                        [NSFont systemFontOfSize:12], NSColor.secondaryLabelColor);
    [header addSubview:self.status];
    NSMenuItem *heading = [NSMenuItem new];
    heading.view = header;
    [menu addItem:heading];
    [menu addItem:NSMenuItem.separatorItem];
    [self add:@"Открыть диктофон" icon:@"mic" tag:3];
    [self add:@"Приостановить запись" icon:@"pause.circle" tag:6];
    [self add:@"Добавить метку" icon:@"bookmark" tag:7];
    [self add:@"Завершить запись" icon:@"stop.circle" tag:5];
    [menu addItem:NSMenuItem.separatorItem];
    [self add:@"Mini OpenLife" icon:@"pip" tag:1];
    [self add:@"Открыть OpenLife" icon:@"rectangle.split.2x1" tag:2];
    [menu addItem:NSMenuItem.separatorItem];
    NSView *preferences = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 272, 34)];
    self.launchLabel = label(@"Запускать при входе", NSMakeRect(16, 8, 192, 18),
                             [NSFont menuFontOfSize:0], NSColor.labelColor);
    [preferences addSubview:self.launchLabel];
    self.launch = [[NSSwitch alloc] initWithFrame:NSMakeRect(216, 6, 40, 22)];
    self.launch.autoresizingMask = NSViewMinXMargin;
    self.launch.target = self;
    self.launch.action = @selector(toggleLaunch:);
    self.launch.accessibilityLabel = @"Запускать OpenLife при входе";
    [preferences addSubview:self.launch];
    NSMenuItem *option = [NSMenuItem new];
    option.view = preferences;
    [menu addItem:option];
    [self add:@"Настройки…" icon:@"gearshape" tag:4];
    [menu addItem:NSMenuItem.separatorItem];
    [self add:@"Завершить OpenLife" icon:@"power" tag:8];
}
@end

void ol_menu_update(int mode, const char *status, const char *title) {
    NSMenu *menu = controller.item.menu;
    controller.status.stringValue = [NSString stringWithUTF8String:status];
    controller.item.button.title = [NSString stringWithUTF8String:title];
    controller.item.button.toolTip = [@"OpenLife · " stringByAppendingString:controller.status.stringValue];
    if (controller.mode == mode) return;
    controller.mode = mode;
    controller.wave.contentTintColor = mode == 1 ? NSColor.systemRedColor : NSColor.labelColor;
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

void ol_menu_install(const unsigned char *icon, size_t size, OLAction action) {
    controller = [OLStatusMenu new];
    controller.mode = -1;
    controller.action = action;
    [controller install:[[NSImage alloc] initWithData:[NSData dataWithBytes:icon length:size]]];
    ol_menu_update(0, "Готов к записи", "");
}
