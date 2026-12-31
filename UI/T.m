#import <XCTest/XCTest.h>
@interface T : XCTestCase
@end
@implementation T
- (void)chay:(NSString *)ban phan:(NSString *)phan {
    NSString *out = @"/tmp/thu.log", *ack = @"/tmp/thu.ack"; [@"0" writeToFile:ack atomically:YES encoding:NSUTF8StringEncoding error:nil];
    NSString *cu = [NSString stringWithContentsOfFile:out encoding:NSUTF8StringEncoding error:nil] ?: @""; NSUInteger da = [cu componentsSeparatedByString:@"\n"].count - 1;
    XCUIApplication *app = [XCUIApplication new]; app.launchEnvironment = @{ @"BAN": ban, @"PHAN": phan }; [app launch];
    for (int i = 0; i < 900; i++) {
        NSArray *L = [[NSString stringWithContentsOfFile:out encoding:NSUTF8StringEncoding error:nil] ?: @"" componentsSeparatedByString:@"\n"];
        for (; da + 1 < L.count; da++) {
            NSString *s = L[da]; if ([s isEqualToString:@"HET"]) { da++; [app terminate]; return; }
            if (![s hasPrefix:@"@"]) continue;
            NSArray *a = [s componentsSeparatedByString:@" "]; NSString *v = a[1];
            if ([v isEqualToString:@"CHUP"]) [XCUIScreen.mainScreen.screenshot.PNGRepresentation writeToFile:[NSString stringWithFormat:@"/tmp/thu-%@-%@.png", ban, a[2]] atomically:YES];
            if ([v isEqualToString:@"CHAM"] || [v isEqualToString:@"GIU"] || [v isEqualToString:@"KEO"]) {
                XCUICoordinate *o = [app coordinateWithNormalizedOffset:CGVectorMake(0, 0)], *c = [o coordinateWithOffset:CGVectorMake([a[2] doubleValue], [a[3] doubleValue])];
                if ([v isEqualToString:@"CHAM"]) [c tap]; else if ([v isEqualToString:@"GIU"]) [c pressForDuration:.8];
                else [c pressForDuration:.05 thenDragToCoordinate:[o coordinateWithOffset:CGVectorMake([a[4] doubleValue], [a[5] doubleValue])]]; }
            if ([v isEqualToString:@"GO"]) [app typeText:a[2]];
            if ([v isEqualToString:@"XOAY"]) XCUIDevice.sharedDevice.orientation = [a[2] isEqualToString:@"N"] ? UIDeviceOrientationLandscapeLeft : UIDeviceOrientationPortrait;
            if ([v isEqualToString:@"NEN"]) { [XCUIDevice.sharedDevice pressButton:XCUIDeviceButtonHome]; [NSThread sleepForTimeInterval:2]; [app activate]; }
            [[a[0] substringFromIndex:1] writeToFile:ack atomically:YES encoding:NSUTF8StringEncoding error:nil];
        }
        [NSThread sleepForTimeInterval:.2];
    }
    NSLog(@"THU LOI qua gio");
}
- (void)test1 { [NSFileManager.defaultManager removeItemAtPath:@"/tmp/thu.log" error:nil]; [self chay:@"moi" phan:@"gieo"]; }
- (void)test2 { for (int i = 0; i < 3; i++) [self chay:@"cu" phan:@"mo"]; }
- (void)test3 { for (int i = 0; i < 3; i++) [self chay:@"moi" phan:@"mo"]; }
- (void)test4 { [self chay:@"moi" phan:@"het"]; }
@end
