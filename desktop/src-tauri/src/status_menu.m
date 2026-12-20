#import <AppKit/AppKit.h>

typedef int (*OLAction)(int);

@interface OLStatusMenu : NSObject <NSMenuDelegate>
@property(nonatomic, strong) NSStatusItem *item;
@property(nonatomic, strong) NSMenuItem *launch;
@property(nonatomic) OLAction action;
@property(nonatomic) int mode;
@end

static OLStatusMenu *controller;

// Keep the titled window's native corners and shadow in Mini.
void ol_mini_frame(void *handle, int mini) {
    NSWindow *window = (__bridge NSWindow *)handle;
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
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"OpenLife"];
    menu.autoenablesItems = NO;
    menu.delegate = self;
    self.item.menu = menu;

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
    NSMenu *menu = controller.item.menu;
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

void ol_menu_install(const unsigned char *icon, size_t size, OLAction action) {
    controller = [OLStatusMenu new];
    controller.mode = -1;
    controller.action = action;
    [controller install:[[NSImage alloc] initWithData:[NSData dataWithBytes:icon length:size]]];
    ol_menu_update(0, "Готов к записи", "");
}
