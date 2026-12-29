#import <XCTest/XCTest.h>
@interface XCPointerEventPath : NSObject
- (instancetype)initForTouchAtPoint:(CGPoint)p offset:(double)t;
- (void)moveToPoint:(CGPoint)p atOffset:(double)t;
- (void)liftUpAtOffset:(double)t;
@end
@interface XCSynthesizedEventRecord : NSObject
- (instancetype)initWithName:(NSString *)n interfaceOrientation:(long long)o;
- (void)addPointerEventPath:(XCPointerEventPath *)p;
- (BOOL)synthesizeWithError:(NSError **)e;
@end
@interface T : XCTestCase
@end
@implementation T
typedef struct { double t0, t1; } Lan;
// hai ngón: khoảng cách g0 -> g1 (hệ số 0.35 mỗi trục), tâm c đi thêm m. Ngón 1 kéo trước `truoc` giây một đoạn pre; nhấc lệch `lechNhac` giây.
- (void)chum:(CGPoint)c g0:(double)g0 g1:(double)g1 m:(CGPoint)m truoc:(double)truoc pre:(double)pre lechNhac:(double)ln {
    Class P = NSClassFromString(@"XCPointerEventPath"), R = NSClassFromString(@"XCSynthesizedEventRecord");
    XCSynthesizedEventRecord *r = [[R alloc] initWithName:@"chum" interfaceOrientation:1];
    double D = 0.45; int n = 27;
    CGPoint a0 = CGPointMake(c.x - g0 * .35, c.y - g0 * .35), b0 = CGPointMake(c.x + g0 * .35, c.y + g0 * .35);
    XCPointerEventPath *A = [[P alloc] initForTouchAtPoint:CGPointMake(a0.x, a0.y + pre) offset:0];
    int k = MAX(1, (int)(truoc / 0.016)); for (int i = 1; i <= k && truoc > 0; i++) [A moveToPoint:CGPointMake(a0.x, a0.y + pre * (1 - (double)i / k)) atOffset:truoc * i / k];
    XCPointerEventPath *B = [[P alloc] initForTouchAtPoint:b0 offset:truoc + 0.005];
    CGPoint a = a0;
    for (int i = 1; i <= n; i++) { double q = (double)i / n, g = g0 + (g1 - g0) * q, x = c.x + m.x * q, y = c.y + m.y * q, t = truoc + 0.02 + D * q;
        a = CGPointMake(x - g * .35, y - g * .35); [A moveToPoint:a atOffset:t]; [B moveToPoint:CGPointMake(x + g * .35, y + g * .35) atOffset:t]; }
    double e = truoc + 0.02 + D + 0.02; [B liftUpAtOffset:e];
    for (int i = 1; i <= 4 && ln > 0; i++) [A moveToPoint:CGPointMake(a.x + 2 * i, a.y + 2 * i) atOffset:e + ln * i / 5];
    [A liftUpAtOffset:e + ln + 0.005]; [r addPointerEventPath:A]; [r addPointerEventPath:B];
    NSError *er = nil; BOOL ok = [r synthesizeWithError:&er]; if (!ok) NSLog(@"THU LOI %@", er);
}
- (void)chay:(NSString *)ban {
    NSString *out = [NSString stringWithFormat:@"/tmp/thu-%@.log", ban]; [NSFileManager.defaultManager removeItemAtPath:out error:nil];
    XCUIApplication *app = [XCUIApplication new]; app.launchEnvironment = @{ @"BAN": ban, @"OUT": out }; [app launch];
    BOOL ready = NO;
    for (int i = 0; i < 120 && !ready; i++) { [NSThread sleepForTimeInterval:1]; ready = [[NSString stringWithContentsOfFile:out encoding:NSUTF8StringEncoding error:nil] containsString:@"SANSANG"]; }
    XCTAssertTrue(ready); [NSThread sleepForTimeInterval:2];
    void (^nghi)(double) = ^(double s) { [NSThread sleepForTimeInterval:s]; };
    CGPoint c = CGPointMake(215, 300), o = CGPointZero;
    for (int i = 0; i < 9; i++) { [self chum:c g0:120 g1:220 m:o truoc:0 pre:0 lechNhac:0]; nghi(.15); } nghi(4);                       // 1..9
    for (int i = 0; i < 6; i++) { [self chum:c g0:120 g1:200 m:CGPointMake(20, 30) truoc:.12 pre:70 lechNhac:.06]; nghi(.15); } nghi(4);  // 10..15 kéo 1 ngón trước
    for (int i = 0; i < 6; i++) { [self chum:c g0:120 g1:200 m:CGPointMake(-15, 25) truoc:.03 pre:6 lechNhac:.05]; nghi(.1); }             // 16..21 như tay thật
    for (int i = 0; i < 4; i++) { [self chum:c g0:220 g1:130 m:CGPointMake(10, -20) truoc:.03 pre:6 lechNhac:.05]; nghi(.1); } nghi(1);    // 22..25 thu nhỏ
    // thu nhỏ: đang kéo một ngón rồi chụm lại, ở nhiều chỗ trên màn hình
    CGPoint cho[] = { {130, 250}, {215, 430}, {300, 600} };
    for (int k = 0; k < 3; k++) { nghi(3.2); for (int i = 0; i < 3; i++) { [self chum:cho[k] g0:120 g1:200 m:o truoc:.1 pre:50 lechNhac:.05]; nghi(.12); }
        for (int i = 0; i < 4; i++) { [self chum:cho[k] g0:200 g1:125 m:CGPointMake(8, 12) truoc:.12 pre:60 lechNhac:.06]; nghi(.12); } } nghi(1);
    XCUIScreenshot *s = XCUIScreen.mainScreen.screenshot; [s.PNGRepresentation writeToFile:[NSString stringWithFormat:@"/tmp/thu-%@.png", ban] atomically:YES];
}

- (void)testCu { [self chay:@"cu"]; }
- (void)testMoi { [self chay:@"moi"]; }
@end
