import UIKit
import MapKit
import ImageIO
import WebKit
import Capacitor

// Empty space between option buttons belongs to the live map.
private final class MapFilterOptions:UIView {
    override func point(inside point:CGPoint,with event:UIEvent?)->Bool {
        subviews.contains{!$0.isHidden && $0.isUserInteractionEnabled && $0.frame.contains(point)}
    }
}

private let routeColor = UIColor { trait in trait.userInterfaceStyle == .dark ? UIColor(red:0.65,green:0.71,blue:1,alpha:1) : UIColor(red:0.275,green:0.35,blue:0.85,alpha:1) }
private let gapColor = UIColor { trait in trait.userInterfaceStyle == .dark ? UIColor(red:0.55,green:0.58,blue:0.7,alpha:0.9) : UIColor(red:0.45,green:0.49,blue:0.62,alpha:0.9) }
// A dashed connector marks an unobserved stretch between two observed segments.
// It is never rendered like an observed route, so a solid line never implies GPS
// was recorded where it was not.
private final class GapPolyline: MKPolyline {}
// A person's trail while the activity is still being recorded. Kept apart from the
// recorded and estimated lines so a new GPS point replaces only this overlay.
private final class LivePolyline: MKPolyline {}
// A road route estimated for a GPS gap (never recorded): a solid line drawn on the
// road in orange, so its colour alone tells it apart from the blue recorded route.
private let estimatedColor = UIColor.systemOrange
private final class EstimatedPolyline: MKPolyline {}
private func estimatedRenderer(_ line: EstimatedPolyline) -> MKPolylineRenderer {
    let renderer = MKPolylineRenderer(polyline: line)
    renderer.strokeColor = estimatedColor; renderer.lineWidth = 3; renderer.lineCap = .round; renderer.lineJoin = .round
    return renderer
}
// A route drawn in its own colour: named segments, the section being chosen in
// the segment editor, and the recording behind them when it is muted.
private final class StyledLine: MKPolyline {
    var color: UIColor = .systemGray3
    var activityID:String?
    var highlighted=false
    var displayWidth:CGFloat {highlighted ? max(8,width+3) : width}
    var width: CGFloat = 5
}
private struct StyledRoute {
    let coordinates: [CLLocationCoordinate2D]
    let color: UIColor
    let width: CGFloat
    let activityID:String?
}
private let mutedRouteColor = UIColor { trait in trait.userInterfaceStyle == .dark ? UIColor(white:0.55,alpha:0.85) : UIColor(white:0.62,alpha:0.85) }
// "#RRGGBB" only; anything else is the route colour.
private func hexColor(_ value: Any?) -> UIColor {
    guard let text=value as? String,text.count==7,text.hasPrefix("#"),let rgb=UInt32(text.dropFirst(),radix:16) else { return routeColor }
    return UIColor(red:CGFloat((rgb>>16)&0xff)/255,green:CGFloat((rgb>>8)&0xff)/255,blue:CGFloat(rgb&0xff)/255,alpha:1)
}
private func styledRenderer(_ line: StyledLine) -> MKPolylineRenderer {
    let renderer=MKPolylineRenderer(polyline:line)
    renderer.strokeColor=line.color;renderer.lineWidth=line.displayWidth;renderer.lineCap = .round;renderer.lineJoin = .round
    return renderer
}
// The lines a payload draws: the routes (muted grey when "muted") and then the
// styled routes above them.
private func routeOverlays(_ content: MapContent) -> [MKPolyline] {
    var lines: [MKPolyline] = []
    for segment in content.routes where segment.count>1 {
        if content.muted { let line=StyledLine(coordinates:segment,count:segment.count);line.color=mutedRouteColor;line.width=3;lines.append(line) }
        else { lines.append(MKPolyline(coordinates:segment,count:segment.count)) }
    }
    for route in content.styled { let line=StyledLine(coordinates:route.coordinates,count:route.coordinates.count);line.color=route.color;line.width=route.width;line.activityID=route.activityID;lines.append(line) }
    return lines
}
private func coordinate(_ value: Any?) -> CLLocationCoordinate2D? {
    guard let p=value as? [Double],p.count==2,p.allSatisfy({$0.isFinite}),abs(p[0])<=90,abs(p[1])<=180 else { return nil }
    return CLLocationCoordinate2D(latitude:p[0],longitude:p[1])
}

// MARK: Map overview (route density, clustered photos, photo preview card)

// The overview's route density: one multi-polyline per weight bucket and zoom
// band, so thousands of journeys are a handful of overlays.
private final class DensityLines:MKMultiPolyline {
    var weight=1
}
// The selected photo's journey, drawn above the density with a casing.
private final class HighlightLine:MKPolyline {
    var casing=false
}
private let brandAccent=UIColor { trait in trait.userInterfaceStyle == .dark ? UIColor(red:0.65,green:0.71,blue:1,alpha:1) : UIColor(red:0.275,green:0.35,blue:0.85,alpha:1) }
// The plugin owns this button (expandButtons); the tag lets the coordinator place it.
private let mapExpandTag=8801
private let mapMarkTag=8802
private func applyMapStyle(_ map:MKMapView,_ style:String) {
    if #available(iOS 16.0, *) {map.preferredConfiguration=style=="satellite" ? MKHybridMapConfiguration(elevationStyle:.realistic) : MKStandardMapConfiguration(elevationStyle:.realistic)}
    else {map.mapType=style=="satellite" ? .hybrid : .standard}
}
private let personTrailColor=UIColor { trait in
    trait.userInterfaceStyle == .dark ? UIColor(red:0.48,green:0.67,blue:1,alpha:1) : UIColor(red:0.18,green:0.27,blue:0.86,alpha:1)
}
private let onBrandAccent=UIColor { trait in trait.userInterfaceStyle == .dark ? UIColor(red:0.08,green:0.11,blue:0.22,alpha:1) : .white }
// Rarely travelled paths are thin and translucent in the app's accent; the most
// travelled warm up to a bright coral-orange, like a personal heatmap.
private func densityStyle(_ weight:Int)->(color:UIColor,width:CGFloat) {
    let style=DensityTrailStyle.value(weight)
    let color:UIColor
    switch weight {
    case ...2:color=personTrailColor
    case 3:color=UIColor(red:0.56,green:0.36,blue:0.92,alpha:1)
    case 4:color=UIColor(red:0.93,green:0.32,blue:0.52,alpha:1)
    default:color=UIColor(red:1,green:0.55,blue:0.2,alpha:1)
    }
    return (color.withAlphaComponent(style.opacity),style.width)
}
private func densityRenderer(_ lines:DensityLines,dimmed:Bool)->MKOverlayRenderer {
    let renderer=MKMultiPolylineRenderer(multiPolyline:lines)
    let style=densityStyle(lines.weight)
    renderer.strokeColor=style.color;renderer.lineWidth=style.width
    renderer.lineCap = .round;renderer.lineJoin = .round
    renderer.alpha=dimmed ? 0.3 : 1
    return renderer
}
private func highlightRenderer(_ line:HighlightLine)->MKOverlayRenderer {
    let renderer=MKPolylineRenderer(polyline:line)
    renderer.strokeColor=line.casing ? UIColor.systemBackground.withAlphaComponent(0.95) : brandAccent
    renderer.lineWidth=line.casing ? 7 : 4
    renderer.lineCap = .round;renderer.lineJoin = .round
    return renderer
}

// Sent once per key by the web layer (setOverview) and named by every embed after
// that. Parsed off the main thread; immutable afterwards.
private final class OverviewData {
    let key:String
    let cells:[Double]
    let levels:[[DensityLines]]
    let focus:[CLLocationCoordinate2D]
    let photos:[[String:Any]]
    let routes:[String:[[CLLocationCoordinate2D]]]
    init?(_ options:[AnyHashable:Any]) {
        guard let key=options["key"] as? String,!key.isEmpty,key.count<=80 else {return nil}
        self.key=key
        var cells:[Double]=[],levels:[[DensityLines]]=[]
        for level in (options["levels"] as? [[String:Any]] ?? []).prefix(6) {
            guard let cell=(level["cell"] as? NSNumber)?.doubleValue,cell.isFinite,cell>0 else {continue}
            var overlays:[DensityLines]=[]
            for bucket in (level["buckets"] as? [[String:Any]] ?? []).prefix(5) {
                let lines=(bucket["lines"] as? [[[Double]]] ?? []).prefix(40000).compactMap { line -> MKPolyline? in
                    let points=line.prefix(5000).compactMap{coordinate($0)}
                    return points.count>1 ? MKPolyline(coordinates:points,count:points.count) : nil
                }
                guard !lines.isEmpty else {continue}
                let overlay=DensityLines(lines)
                overlay.weight=max(1,min(5,(bucket["weight"] as? NSNumber)?.intValue ?? 1))
                overlays.append(overlay)
            }
            cells.append(cell);levels.append(overlays.sorted{$0.weight<$1.weight})
        }
        self.cells=cells;self.levels=levels
        if let f=options["focus"] as? [Double],f.count==4,let south=coordinate([f[0],f[1]]),let north=coordinate([f[2],f[3]]) {focus=[south,north]} else {focus=[]}
        photos=Array((options["photos"] as? [[String:Any]] ?? []).prefix(3000)).filter{coordinate($0["point"]) != nil && $0["photoID"] is String && $0["journeyID"] is String}
        var routes:[String:[[CLLocationCoordinate2D]]]=[:]
        for (id,value) in (options["routes"] as? [String:Any] ?? [:]).prefix(3000) {
            let segments=(value as? [[[Double]]] ?? []).prefix(50).map{Array($0.prefix(2000)).compactMap{coordinate($0)}}.filter{$0.count>1}
            if !segments.isEmpty {routes[id]=segments}
        }
        self.routes=routes
    }
}
private var overviewStore:[String:OverviewData]=[:]
private var overviewOrder:[String]=[]
// Looking an overview up marks it in use, so the overview a map is showing is
// never the one evicted when newer filters are sent.
private func overviewData(_ key:String)->OverviewData? {
    guard let data=overviewStore[key] else {return nil}
    overviewOrder.removeAll{$0==key};overviewOrder.append(key)
    return data
}
private func storeOverview(_ data:OverviewData) {
    overviewStore[data.key]=data
    overviewOrder.removeAll{$0==data.key};overviewOrder.append(data.key)
    while overviewOrder.count>6 {overviewStore.removeValue(forKey:overviewOrder.removeFirst())}
}

// Journal photos are read only while the app is unlocked and only for the
// signed-in owner (the same checks as before); the cache is keyed by owner so
// another account never sees them.
private let photoImageCache=NSCache<NSString,UIImage>()
// Photos are read, decrypted and decoded here, never on the main thread, so a
// map full of photo markers does not stall scrolling.
private let photoQueue=DispatchQueue(label:"letm3go.map-photos",qos:.userInitiated,attributes:.concurrent)
private struct JournalPhotoFile {let key:NSString;let storage:RecordingStorage;let name:String}
// Main thread: where the photo is, if it may be shown now (the recorder's
// state lives on the main thread).
private func journalPhotoFile(_ photoID:String,size:CGFloat,circle:Bool)->JournalPhotoFile? {
    let recorder=LocationRecorder.shared
    guard recorder.uiUnlocked,let owner=recorder.ownerID,let storage=recorder.storage,
          let trip=recorder.trips.first(where:{$0.details?.photos.contains(where:{$0.id==photoID}) == true}),
          let photo=trip.details?.photos.first(where:{$0.id==photoID}) else {return nil}
    return JournalPhotoFile(key:NSString(string:"\(owner)|\(photoID)|\(size)|\(circle)"),storage:storage,name:"media/\(photo.filename)")
}
private func cachedJournalPhoto(_ photoID:String,size:CGFloat,circle:Bool)->UIImage? {
    let recorder=LocationRecorder.shared
    guard recorder.uiUnlocked,let owner=recorder.ownerID else {return nil}
    return photoImageCache.object(forKey:NSString(string:"\(owner)|\(photoID)|\(size)|\(circle)"))
}
// Any thread. ImageIO downsamples to the size shown instead of decoding the
// whole photo.
private func renderJournalPhoto(_ file:JournalPhotoFile,size:CGFloat,circle:Bool,scale:CGFloat)->UIImage? {
    guard let data=try? file.storage.readData(name:file.name),let source=CGImageSourceCreateWithData(data as CFData,nil) else {return nil}
    let options:[CFString:Any]=[kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,
        kCGImageSourceShouldCacheImmediately:true,kCGImageSourceThumbnailMaxPixelSize:max(1,size*scale*1.5)]
    guard let cgImage=CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary) else {return nil}
    let picture=UIImage(cgImage:cgImage)
    let format=UIGraphicsImageRendererFormat();format.scale=scale
    let image=UIGraphicsImageRenderer(size:CGSize(width:size,height:size),format:format).image { _ in
        let bounds=CGRect(x:0,y:0,width:size,height:size)
        (circle ? UIBezierPath(ovalIn:bounds) : UIBezierPath(roundedRect:bounds,cornerRadius:size*0.18)).addClip()
        let ratio=max(size/picture.size.width,size/picture.size.height)
        let width=picture.size.width*ratio,height=picture.size.height*ratio
        picture.draw(in:CGRect(x:(size-width)/2,y:(size-height)/2,width:width,height:height))
    }
    photoImageCache.setObject(image,forKey:file.key)
    return image
}
// Now, for one photo (the preview card, a snapshot).
private func journalPhotoImage(_ photoID:String,size:CGFloat,circle:Bool)->UIImage? {
    if let cached=cachedJournalPhoto(photoID,size:size,circle:circle) {return cached}
    guard let file=journalPhotoFile(photoID,size:size,circle:circle) else {return nil}
    return renderJournalPhoto(file,size:size,circle:circle,scale:UIScreen.main.scale)
}
// In the background, for markers: `done` runs on the main thread once it is ready.
private func loadJournalPhoto(_ photoID:String,size:CGFloat,circle:Bool,done:@escaping()->Void) {
    guard let file=journalPhotoFile(photoID,size:size,circle:circle) else {return}
    let scale=UIScreen.main.scale
    photoQueue.async {
        guard renderJournalPhoto(file,size:size,circle:circle,scale:scale) != nil else {return}
        DispatchQueue.main.async(execute:done)
    }
}
// A photo on the overview: a small circular thumbnail with a white ring and a
// soft shadow; a photo glyph when the image is not on this device.
// With load false, only an already decoded thumbnail is used (markers load
// theirs in the background); otherwise it is read now.
private func overviewPhotoMarker(_ photoID:String?,size:CGFloat=40,count:Int=0,load:Bool=true)->UIImage {
    let pad:CGFloat=4
    return UIGraphicsImageRenderer(size:CGSize(width:size+pad*2,height:size+pad*2)).image { context in
        let ctx=context.cgContext
        let bounds=CGRect(x:pad,y:pad,width:size,height:size)
        ctx.saveGState()
        ctx.setShadow(offset:CGSize(width:0,height:1),blur:3,color:UIColor.black.withAlphaComponent(0.3).cgColor)
        UIColor.white.setFill();ctx.fillEllipse(in:bounds)
        ctx.restoreGState()
        let inner=bounds.insetBy(dx:2.5,dy:2.5)
        if let photoID=photoID,let thumbnail=load ? journalPhotoImage(photoID,size:inner.width,circle:true) : cachedJournalPhoto(photoID,size:inner.width,circle:true) {
            thumbnail.draw(in:inner)
        } else {
            brandAccent.setFill();ctx.fillEllipse(in:inner)
            if let glyph=UIImage(systemName:"photo.fill")?.withTintColor(.white,renderingMode:.alwaysOriginal) {glyph.draw(in:inner.insetBy(dx:inner.width*0.27,dy:inner.height*0.3))}
        }
        if count>1 {
            let label=(count>99 ? "99+" : String(count)) as NSString
            let attributes:[NSAttributedString.Key:Any]=[.font:UIFont.systemFont(ofSize:11,weight:.bold),.foregroundColor:UIColor.white]
            let s=label.size(withAttributes:attributes)
            let badge=CGRect(x:bounds.maxX-s.width-6,y:bounds.minY-pad+1,width:s.width+10,height:17)
            UIColor.white.setFill();UIBezierPath(roundedRect:badge.insetBy(dx:-1.5,dy:-1.5),cornerRadius:10).fill()
            UIColor(red:1,green:0.45,blue:0.2,alpha:1).setFill();UIBezierPath(roundedRect:badge,cornerRadius:8.5).fill()
            label.draw(at:CGPoint(x:badge.midX-s.width/2,y:badge.midY-s.height/2),withAttributes:attributes)
        }
    }
}
private final class PhotoAnnotationView:MKAnnotationView {
    static let reuse="overview-photo"
    override init(annotation:MKAnnotation?,reuseIdentifier:String?) {
        super.init(annotation:annotation,reuseIdentifier:reuseIdentifier)
        clusteringIdentifier="overview-photos"
        canShowCallout=false
        collisionMode = .circle
        displayPriority = .defaultHigh
        isAccessibilityElement=true
        accessibilityTraits = .button
    }
    required init?(coder:NSCoder){fatalError("init(coder:) unavailable")}
    // Nearby photos merge into one cluster as the map zooms out.
    override func prepareForDisplay() {
        super.prepareForDisplay()
        clusteringIdentifier="overview-photos"
        guard let pin=annotation as? JourneyPin else {return}
        let photoID=pin.metadata["photoID"] as? String
        image=overviewPhotoMarker(photoID,load:false)
        if let photoID=photoID,cachedJournalPhoto(photoID,size:35,circle:true)==nil {
            loadJournalPhoto(photoID,size:35,circle:true) { [weak self, weak pin] in
                guard let self=self,let pin=pin,self.annotation===pin else {return}
                self.image=overviewPhotoMarker(photoID,load:false)
            }
        }
        let journey=(pin.metadata["journeyTitle"] as? String).flatMap{$0.isEmpty ? nil : $0}
        accessibilityLabel=["Photo",journey,pin.metadata["journeyDate"] as? String].compactMap{$0}.joined(separator:", ")
        accessibilityHint="Shows its journey"
    }
    override func setSelected(_ selected:Bool,animated:Bool) {
        super.setSelected(selected,animated:animated)
        zPriority=selected ? .max : .defaultUnselected
        let change={self.transform=selected ? CGAffineTransform(scaleX:1.3,y:1.3) : .identity}
        if animated && !UIAccessibility.isReduceMotionEnabled {UIView.animate(withDuration:0.22,delay:0,usingSpringWithDamping:0.7,initialSpringVelocity:0,options:[.allowUserInteraction],animations:change)} else {change()}
    }
}
private final class PhotoClusterView:MKAnnotationView {
    static let reuse="overview-photo-cluster"
    override init(annotation:MKAnnotation?,reuseIdentifier:String?) {
        super.init(annotation:annotation,reuseIdentifier:reuseIdentifier)
        canShowCallout=false
        collisionMode = .circle
        displayPriority = .defaultHigh
        isAccessibilityElement=true
        accessibilityTraits = .button
    }
    required init?(coder:NSCoder){fatalError("init(coder:) unavailable")}
    override func prepareForDisplay() {
        super.prepareForDisplay()
        guard let cluster=annotation as? MKClusterAnnotation else {return}
        let members=cluster.memberAnnotations.compactMap{$0 as? JourneyPin}
        let photoID=members.first?.metadata["photoID"] as? String
        image=overviewPhotoMarker(photoID,size:46,count:members.count,load:false)
        if let photoID=photoID,cachedJournalPhoto(photoID,size:41,circle:true)==nil {
            loadJournalPhoto(photoID,size:41,circle:true) { [weak self, weak cluster] in
                guard let self=self,let cluster=cluster,self.annotation===cluster else {return}
                self.image=overviewPhotoMarker(photoID,size:46,count:members.count,load:false)
            }
        }
        accessibilityLabel="\(members.count) photos"
        accessibilityHint="Zooms in to the photos"
    }
}
// Overview photos and their clusters, for both the embedded and full-screen map.
private func overviewAnnotationView(_ mapView:MKMapView,_ annotation:MKAnnotation)->MKAnnotationView? {
    if let cluster=annotation as? MKClusterAnnotation {
        let view=mapView.dequeueReusableAnnotationView(withIdentifier:PhotoClusterView.reuse) ?? PhotoClusterView(annotation:cluster,reuseIdentifier:PhotoClusterView.reuse)
        view.annotation=cluster
        return view
    }
    guard let pin=annotation as? JourneyPin,pin.isOverviewPhoto else {return nil}
    let view=mapView.dequeueReusableAnnotationView(withIdentifier:PhotoAnnotationView.reuse) ?? PhotoAnnotationView(annotation:pin,reuseIdentifier:PhotoAnnotationView.reuse)
    view.annotation=pin
    return view
}

// The preview for a selected photo: thumbnail, journey, date and distance (only
// what is known), View journey and View photo. Drawn inside the map view, so it
// can never be hidden behind MapKit, and above the map's bottom edge, so it never
// sits under the tab bar.
private final class PhotoCard:UIView {
    let thumbnail=UIImageView()
    let titleLabel=UILabel()
    let detailLabel=UILabel()
    let journeyButton:UIButton
    let photoButton:UIButton
    let closeButton=UIButton(type:.system)
    override init(frame:CGRect) {
        let scaled=UIConfigurationTextAttributesTransformer { attributes in
            var updated=attributes
            updated.font=UIFontMetrics(forTextStyle:.subheadline).scaledFont(for:.systemFont(ofSize:15,weight:.semibold))
            return updated
        }
        var primary=UIButton.Configuration.filled()
        primary.title="View journey";primary.baseBackgroundColor=brandAccent;primary.baseForegroundColor=onBrandAccent;primary.cornerStyle = .large
        primary.titleTextAttributesTransformer=scaled
        var secondary=UIButton.Configuration.gray()
        secondary.title="View photo";secondary.baseForegroundColor = .label;secondary.cornerStyle = .large
        secondary.titleTextAttributesTransformer=scaled
        journeyButton=UIButton(configuration:primary);photoButton=UIButton(configuration:secondary)
        super.init(frame:frame)
        layer.cornerRadius=20;layer.cornerCurve = .continuous;clipsToBounds=true
        let blur=UIVisualEffectView(effect:UIBlurEffect(style:.systemThickMaterial))
        blur.translatesAutoresizingMaskIntoConstraints=false
        addSubview(blur)
        thumbnail.clipsToBounds=true;thumbnail.layer.cornerRadius=12;thumbnail.layer.cornerCurve = .continuous
        thumbnail.backgroundColor = .tertiarySystemFill;thumbnail.tintColor = .secondaryLabel
        titleLabel.font=UIFont.preferredFont(forTextStyle:.headline);titleLabel.adjustsFontForContentSizeCategory=true;titleLabel.numberOfLines=2
        detailLabel.font=UIFont.preferredFont(forTextStyle:.subheadline);detailLabel.adjustsFontForContentSizeCategory=true;detailLabel.textColor = .secondaryLabel;detailLabel.numberOfLines=2
        closeButton.setImage(UIImage(systemName:"xmark.circle.fill",withConfiguration:UIImage.SymbolConfiguration(pointSize:22)),for:.normal)
        closeButton.tintColor = .tertiaryLabel
        closeButton.accessibilityLabel="Close photo preview"
        let text=UIStackView(arrangedSubviews:[titleLabel,detailLabel]);text.axis = .vertical;text.spacing=2
        let top=UIStackView(arrangedSubviews:[thumbnail,text,closeButton]);top.spacing=12;top.alignment = .center
        let actions=UIStackView(arrangedSubviews:[journeyButton,photoButton]);actions.spacing=10;actions.distribution = .fillEqually
        let stack=UIStackView(arrangedSubviews:[top,actions]);stack.axis = .vertical;stack.spacing=12
        stack.translatesAutoresizingMaskIntoConstraints=false
        blur.contentView.addSubview(stack)
        NSLayoutConstraint.activate([
            blur.leadingAnchor.constraint(equalTo:leadingAnchor),blur.trailingAnchor.constraint(equalTo:trailingAnchor),blur.topAnchor.constraint(equalTo:topAnchor),blur.bottomAnchor.constraint(equalTo:bottomAnchor),
            stack.leadingAnchor.constraint(equalTo:blur.contentView.leadingAnchor,constant:14),stack.trailingAnchor.constraint(equalTo:blur.contentView.trailingAnchor,constant:-8),
            stack.topAnchor.constraint(equalTo:blur.contentView.topAnchor,constant:12),stack.bottomAnchor.constraint(equalTo:blur.contentView.bottomAnchor,constant:-14),
            thumbnail.widthAnchor.constraint(equalToConstant:56),thumbnail.heightAnchor.constraint(equalToConstant:56),
            closeButton.widthAnchor.constraint(equalToConstant:44),closeButton.heightAnchor.constraint(equalToConstant:44),
            journeyButton.heightAnchor.constraint(greaterThanOrEqualToConstant:44)
        ])
        accessibilityElements=[titleLabel,detailLabel,journeyButton,photoButton,closeButton]
    }
    required init?(coder:NSCoder){fatalError("init(coder:) unavailable")}
    func show(_ metadata:[String:Any]) {
        let activity=metadata["activityID"] as? String != nil
        photoButton.isHidden=activity
        journeyButton.configuration?.title=activity ? "Open activity" : "View journey"
        closeButton.accessibilityLabel=activity ? "Close activity preview" : "Close photo preview"
        if activity {thumbnail.preferredSymbolConfiguration=UIImage.SymbolConfiguration(pointSize:24,weight:.semibold);thumbnail.image=(metadata["symbol"] as? String).flatMap{UIImage(systemName:$0)} ?? UIImage(systemName:"figure.mixed.cardio");thumbnail.contentMode = .center}
        else if let photoID=metadata["photoID"] as? String,let image=journalPhotoImage(photoID,size:112,circle:false) {thumbnail.image=image;thumbnail.contentMode = .scaleAspectFill}
        else {thumbnail.image=UIImage(systemName:"photo");thumbnail.contentMode = .center}
        let text={(value:Any?)->String? in (value as? String).flatMap{$0.isEmpty ? nil : $0}}
        titleLabel.text=text(metadata["journeyTitle"]) ?? text(metadata["title"]) ?? "Journey photo"
        let detail=[text(metadata["journeyDate"]),text(metadata["journeyDistance"])].compactMap{$0}
        detailLabel.text=activity ? metadata["detail"] as? String : detail.joined(separator:" · ")
        detailLabel.isHidden=detailLabel.text?.isEmpty != false
    }
}

private func friendInitialBubble(_ name:String,size:CGFloat=54)->UIImage {
    let display=String(name.prefix(1)).uppercased()
    let renderer=UIGraphicsImageRenderer(size:CGSize(width:size,height:size))
    return renderer.image { ctx in
        let bounds=CGRect(x:0,y:0,width:size,height:size)
        UIColor.systemIndigo.setFill()
        ctx.cgContext.fillEllipse(in:bounds.insetBy(dx:2,dy:2))
        UIColor.white.setStroke()
        let ring=UIBezierPath(ovalIn:bounds.insetBy(dx:2,dy:2))
        ring.lineWidth=3;ring.stroke()
        let font=UIFont.systemFont(ofSize:size*0.4,weight:.bold)
        let attrs:[NSAttributedString.Key:Any]=[.font:font,.foregroundColor:UIColor.white]
        let rect=(display as NSString).boundingRect(with:bounds.size,options:[],attributes:attrs,context:nil)
        (display as NSString).draw(at:CGPoint(x:(size-rect.width)/2,y:(size-rect.height)/2),withAttributes:attrs)
    }
}
private func journalPhotoThumbnail(_ photoID:String, size:CGFloat=48)->UIImage? {
    let recorder=LocationRecorder.shared
    guard recorder.uiUnlocked,recorder.ownerID != nil,
          let storage=recorder.storage,
          let trip=recorder.trips.first(where:{$0.details?.photos.contains(where:{$0.id==photoID}) == true}),
          let photo=trip.details?.photos.first(where:{$0.id==photoID}),
          let data=try? storage.readData(name:"media/\(photo.filename)"),
          let source=UIImage(data:data) else {return nil}
    let renderer=UIGraphicsImageRenderer(size:CGSize(width:size,height:size))
    return renderer.image { _ in
        let bounds=CGRect(x:0,y:0,width:size,height:size)
        UIBezierPath(ovalIn:bounds).addClip()
        let ratio=max(size/source.size.width,size/source.size.height)
        let width=source.size.width*ratio,height=source.size.height*ratio
        source.draw(in:CGRect(x:(size-width)/2,y:(size-height)/2,width:width,height:height))
        UIColor.white.setStroke()
        let ring=UIBezierPath(ovalIn:bounds.insetBy(dx:2,dy:2));ring.lineWidth=3;ring.stroke()
    }
}
// People on the map. Everyone at one place (grouped by the web layer) is a single
// marker: an overlapping stack of avatars so nobody hides behind anyone else, a
// blue ring for the signed-in user, a status dot (green: live, clock: stale) and a
// compact label above the stack ("Home · 2h 15m", "Gym · 42m", "12 min ago").
private let avatarCache=NSCache<NSString,UIImage>()
private func avatarImage(_ source:String?)->UIImage? {
    guard let source=source,source.hasPrefix("data:image/"),let comma=source.firstIndex(of:",") else {return nil}
    let key=NSString(string:"\(source.count):\(source.suffix(80))")
    if let cached=avatarCache.object(forKey:key) {return cached}
    guard let data=Data(base64Encoded:String(source[source.index(after:comma)...])),let image=UIImage(data:data) else {return nil}
    avatarCache.setObject(image,forKey:key)
    return image
}
private let markerInk=UIColor(red:0.13,green:0.15,blue:0.22,alpha:1)
// One avatar: the profile photo, else the initial of a real name, else a neutral
// silhouette (never a made-up initial). Blue ring for the signed-in user.
private func drawAvatar(_ member:[String:Any],in rect:CGRect,context ctx:CGContext,ring:CGFloat) {
    let isSelf=member["self"] as? Bool == true
    ctx.saveGState()
    ctx.setShadow(offset:CGSize(width:0,height:1),blur:2.5,color:UIColor.black.withAlphaComponent(0.28).cgColor)
    (isSelf ? UIColor.systemBlue : UIColor.white).setFill()
    ctx.fillEllipse(in:rect)
    ctx.restoreGState()
    let inner=rect.insetBy(dx:ring,dy:ring)
    ctx.saveGState()
    UIBezierPath(ovalIn:inner).addClip()
    if let photo=avatarImage(member["avatar"] as? String) {
        let ratio=max(inner.width/photo.size.width,inner.height/photo.size.height)
        let w=photo.size.width*ratio,h=photo.size.height*ratio
        photo.draw(in:CGRect(x:inner.midX-w/2,y:inner.midY-h/2,width:w,height:h))
    } else {
        (isSelf ? UIColor.systemBlue : UIColor.systemIndigo).setFill();ctx.fill(inner)
        if ((member["initial"] as? String) ?? "").isEmpty,
           let person=UIImage(systemName:"person.fill")?.withTintColor(.white,renderingMode:.alwaysOriginal) {
            person.draw(in:inner.insetBy(dx:inner.width*0.22,dy:inner.height*0.22))
        } else {
            let initial=((member["initial"] as? String) ?? "?") as NSString
            let attributes:[NSAttributedString.Key:Any]=[.font:UIFont.systemFont(ofSize:inner.height*0.45,weight:.bold),.foregroundColor:UIColor.white]
            let s=initial.size(withAttributes:attributes)
            initial.draw(at:CGPoint(x:inner.midX-s.width/2,y:inner.midY-s.height/2),withAttributes:attributes)
        }
    }
    ctx.restoreGState()
}
private func statusDot(_ state:String,at dot:CGRect,context ctx:CGContext) {
    // A dot never claims a live position that has not been received.
    guard state=="live" || state=="stale" else {return}
    UIColor.white.setFill();ctx.fillEllipse(in:dot)
    (state=="live" ? UIColor.systemGreen : UIColor.systemGray).setFill();ctx.fillEllipse(in:dot.insetBy(dx:2.2,dy:2.2))
    if state=="stale",let clock=UIImage(systemName:"clock.fill")?.withTintColor(.white,renderingMode:.alwaysOriginal) {
        clock.draw(in:dot.insetBy(dx:dot.width*0.26,dy:dot.height*0.26))
    }
}
// Native image sets contain high-resolution artwork; downsample the annotation
// to map-marker points so a 256 px source does not become a 256 pt marker.
private func homeMarkerArtwork(size:CGFloat=42)->UIImage? {
    guard let source=UIImage(named:"Letm3goHome") else{return nil}
    return UIGraphicsImageRenderer(size:CGSize(width:size,height:size)).image { _ in
        source.draw(in:CGRect(x:0,y:0,width:size,height:size))
    }
}
private func labelSymbol(_ kind:String)->String? {
    switch kind {
    case "home": return "house.fill"
    case "place": return "mappin"
    case "work": return "briefcase.fill"
    case "school": return "graduationcap.fill"
    case "shop": return "bag.fill"
    case "sport": return "sportscourt.fill"
    case "stale": return "clock"
    default: return nil
    }
}
private func peopleMarker(_ metadata:[String:Any])->(image:UIImage,offset:CGPoint) {
    let members=metadata["members"] as? [[String:Any]] ?? []
    let shown=Array(members.prefix(members.count>3 ? 2 : 3))
    let extra=members.count-shown.count
    let size:CGFloat=44,step:CGFloat=29,pillHeight:CGFloat=22
    let home=metadata["home"] as? Bool == true
    // The web layer decides the words; older payloads only say "home".
    let text=((metadata["label"] as? String).map{String($0.prefix(40))}).flatMap{$0.isEmpty ? nil : $0} ?? (home ? "Home" : nil)
    let kind=(metadata["labelKind"] as? String) ?? (home ? "home" : "")
    let slots=max(1,shown.count+(extra>0 ? 1 : 0))
    let stackWidth=size+CGFloat(slots-1)*step
    let pillFont=UIFont.systemFont(ofSize:12,weight:.semibold)
    let ink:UIColor=kind=="stale" ? .darkGray : markerInk
    let attributes:[NSAttributedString.Key:Any]=[.font:pillFont,.foregroundColor:ink]
    let symbolKind = kind=="place" || kind=="stale" ? (metadata["placeIcon"] as? String ?? kind) : kind
    let symbol:UIImage? = kind=="home"
        ? (UIImage(named:"Letm3goHome") ?? UIImage(systemName:"house.fill"))
        : labelSymbol(symbolKind).flatMap{UIImage(systemName:$0,withConfiguration:UIImage.SymbolConfiguration(pointSize:10,weight:.bold))?.withTintColor(ink,renderingMode:.alwaysOriginal)}
    let textWidth=text.map{($0 as NSString).size(withAttributes:attributes).width} ?? 0
    let pillWidth=text==nil ? 0 : textWidth+(symbol==nil ? 0 : 15)+18
    let width=max(stackWidth,pillWidth)+6
    let top:CGFloat=text==nil ? 0 : pillHeight+5
    let height=top+size+6
    let image=UIGraphicsImageRenderer(size:CGSize(width:width,height:height)).image { context in
        let ctx=context.cgContext
        if let text=text {
            let pill=CGRect(x:(width-pillWidth)/2,y:1,width:pillWidth,height:pillHeight)
            ctx.saveGState()
            ctx.setShadow(offset:CGSize(width:0,height:1),blur:2.5,color:UIColor.black.withAlphaComponent(0.22).cgColor)
            UIColor(white:1,alpha:0.97).setFill()
            UIBezierPath(roundedRect:pill,cornerRadius:pillHeight/2).fill()
            ctx.restoreGState()
            var x=pill.minX+9
            if let symbol=symbol {
                symbol.draw(in:CGRect(x:x-1,y:pill.midY-8,width:16,height:16))
                x+=15
            }
            let s=(text as NSString).size(withAttributes:attributes)
            (text as NSString).draw(at:CGPoint(x:x,y:pill.midY-s.height/2),withAttributes:attributes)
        }
        let originX=(width-stackWidth)/2
        for (index,member) in shown.enumerated() {
            let rect=CGRect(x:originX+CGFloat(index)*step,y:top+3,width:size,height:size)
            drawAvatar(member,in:rect,context:ctx,ring:2.5)
            statusDot(member["state"] as? String ?? "",at:CGRect(x:rect.maxX-14,y:rect.maxY-14,width:14,height:14),context:ctx)
        }
        if extra>0 {
            let rect=CGRect(x:originX+CGFloat(shown.count)*step,y:top+3,width:size,height:size)
            UIColor.white.setFill();ctx.fillEllipse(in:rect)
            UIColor.systemGray2.setFill();ctx.fillEllipse(in:rect.insetBy(dx:2.5,dy:2.5))
            let label="+\(extra)" as NSString
            let labelAttributes:[NSAttributedString.Key:Any]=[.font:UIFont.systemFont(ofSize:15,weight:.bold),.foregroundColor:UIColor.white]
            let s=label.size(withAttributes:labelAttributes)
            label.draw(at:CGPoint(x:rect.midX-s.width/2,y:rect.midY-s.height/2),withAttributes:labelAttributes)
        }
    }
    // The avatar centres sit on the coordinate; the label floats above them.
    return (image,CGPoint(x:0,y:-top/2))
}
private func configurePeopleView(_ view:MKAnnotationView,_ pin:JourneyPin) {
    let marker=peopleMarker(pin.metadata)
    view.image=marker.image;view.centerOffset=marker.offset
    view.clipsToBounds=false
    let members=pin.metadata["members"] as? [[String:Any]] ?? []
    // The car runs directly along the 44-point portrait border; the avatar sits
    // 3 pt below the label pill (see peopleMarker).
    let top:CGFloat=(pin.metadata["label"] as? String)?.isEmpty == false ? 27 : ((pin.metadata["home"] as? Bool == true) ? 27 : 0)
    let centre=CGPoint(x:marker.image.size.width/2,y:top+25)
    let orbitKey="\(members.first?["id"] as? String ?? ""):\(centre.x),\(centre.y)"
    // Grouped bubbles represent multiple people; do not imply that everyone is driving.
    let driving=members.count==1 && members[0]["state"] as? String == "live" && members[0]["activity"] as? String == "driving"
    // Every location update redraws the marker; a car still circling the same
    // person in the same place keeps going instead of jumping back to its start.
    // A reused annotation never retains the previous person's car.
    var kept=false
    for child in view.subviews where child.accessibilityIdentifier=="letm3go-driving-car" {
        if driving && !kept && child.accessibilityValue==orbitKey {kept=true;continue}
        child.layer.removeAllAnimations();child.removeFromSuperview()
    }
    if driving,!kept,let artwork=UIImage(named:"Letm3goCar") {
        let car=UIView(frame:CGRect(x:0,y:0,width:24,height:15))
        car.accessibilityIdentifier="letm3go-driving-car"
        car.accessibilityValue=orbitKey
        car.isUserInteractionEnabled=false
        let picture=UIImageView(image:artwork)
        picture.frame=car.bounds;picture.contentMode = .scaleAspectFit
        car.addSubview(picture)
        view.addSubview(car)
        let radius:CGFloat=22
        let orbit=CAKeyframeAnimation(keyPath:"position")
        orbit.path=UIBezierPath(ovalIn:CGRect(x:centre.x-radius,y:centre.y-radius,width:radius*2,height:radius*2)).cgPath
        orbit.rotationMode = .rotateAuto
        orbit.duration=6
        orbit.repeatCount = .infinity
        orbit.calculationMode = .paced
        orbit.isRemovedOnCompletion=false
        car.layer.position=CGPoint(x:centre.x+radius,y:centre.y)
        car.layer.add(orbit,forKey:"letm3go-orbit")
        let suspension=CAKeyframeAnimation(keyPath:"transform.translation.y")
        suspension.values=[0,-1.2,0,0.6,0]
        suspension.keyTimes=[0,0.25,0.5,0.75,1] as [NSNumber]
        suspension.duration=0.42
        suspension.repeatCount = .infinity
        suspension.isRemovedOnCompletion=false
        picture.layer.add(suspension,forKey:"letm3go-suspension")
        if UIAccessibility.isReduceMotionEnabled {
            car.layer.removeAllAnimations()
            picture.layer.removeAllAnimations()
        }
    }
    for child in view.subviews where child.accessibilityIdentifier == "letm3go-person-activity" { child.removeFromSuperview() }
    if members.count == 1, members[0]["state"] as? String == "live",
       let movement = members[0]["activity"] as? String,
       let symbol = ["walking":"figure.walk", "running":"figure.run", "cycling":"bicycle"][movement] {
        let badge = UIImageView(image: UIImage(systemName: symbol))
        badge.frame = CGRect(x: centre.x + 10, y: centre.y + 8, width: 22, height: 22)
        badge.backgroundColor = .systemBackground
        badge.tintColor = .label
        badge.contentMode = .scaleAspectFit
        badge.layer.cornerRadius = 11; badge.clipsToBounds = true
        badge.accessibilityIdentifier = "letm3go-person-activity"
        badge.accessibilityLabel = movement
        view.addSubview(badge)
    }
    view.canShowCallout=true
    view.displayPriority = .required
    view.zPriority = .max
    view.isAccessibilityElement=true
    view.accessibilityLabel=[pin.title,pin.subtitle].compactMap{$0}.joined(separator:". ")
}
private func peopleAnnotationView(_ mapView:MKMapView,_ pin:JourneyPin)->MKAnnotationView {
    let view=mapView.dequeueReusableAnnotationView(withIdentifier:"people") ?? MKAnnotationView(annotation:pin,reuseIdentifier:"people")
    view.annotation=pin
    configurePeopleView(view,pin)
    return view
}
// The small avatar pinned to the edge of the map for someone who is off screen.
private func edgeAvatarImage(_ members:[[String:Any]])->UIImage {
    let size:CGFloat=34
    return UIGraphicsImageRenderer(size:CGSize(width:size+6,height:size+6)).image { context in
        let ctx=context.cgContext
        let rect=CGRect(x:3,y:3,width:size,height:size)
        if let first=members.first {
            drawAvatar(first,in:rect,context:ctx,ring:2.2)
            statusDot(first["state"] as? String ?? "",at:CGRect(x:rect.maxX-12,y:rect.maxY-12,width:12,height:12),context:ctx)
        }
        if members.count>1 {
            let label="+\(members.count-1)" as NSString
            let attributes:[NSAttributedString.Key:Any]=[.font:UIFont.systemFont(ofSize:10,weight:.bold),.foregroundColor:UIColor.white]
            let s=label.size(withAttributes:attributes)
            let badge=CGRect(x:rect.maxX-s.width-8,y:rect.minY-2,width:s.width+8,height:15)
            UIColor.white.setFill();UIBezierPath(roundedRect:badge.insetBy(dx:-1.5,dy:-1.5),cornerRadius:9).fill()
            UIColor.systemIndigo.setFill();UIBezierPath(roundedRect:badge,cornerRadius:7.5).fill()
            label.draw(at:CGPoint(x:badge.midX-s.width/2,y:badge.midY-s.height/2),withAttributes:attributes)
        }
    }
}

// Stable identity for a pin, so an update moves or redraws the existing marker
// instead of replacing every annotation. People pins carry their own id (the
// user ids at that place); other pins are identified by what they show.
// A named segment's label, in the segment's colour, with its name always shown.
// Small flags retain exact recorded coordinates; MapKit handles collision clustering.
// Each activity's number is a round badge that sits on its own line, so the order of the day reads along
// the route. It is never merged with its neighbours: the web layer spreads the anchors along the lines.
private func activityBadgeImage(_ text:String,selected:Bool,time:String="")->UIImage {
    let diameter:CGFloat=selected ? 28 : 22
    let margin:CGFloat=4
    // The start time rides in a small pill to the right of the number; the number itself stays on the route.
    let timeAttrs:[NSAttributedString.Key:Any]=[.font:UIFont.monospacedDigitSystemFont(ofSize:10,weight:.semibold),.foregroundColor:UIColor(white:0.12,alpha:1)]
    let timeSize=time.isEmpty ? CGSize.zero : (time as NSString).size(withAttributes:timeAttrs)
    let pillWidth:CGFloat=time.isEmpty ? 0 : timeSize.width+14
    let pillHeight:CGFloat=16
    let overlap:CGFloat=8
    let width=margin*2+diameter+(time.isEmpty ? 0 : pillWidth-overlap)
    return UIGraphicsImageRenderer(size:CGSize(width:width,height:diameter+margin*2)).image { context in
        let ring=CGRect(x:margin,y:margin,width:diameter,height:diameter)
        if !time.isEmpty {
            let pill=CGRect(x:ring.maxX-overlap,y:ring.midY-pillHeight/2,width:pillWidth,height:pillHeight)
            context.cgContext.setShadow(offset:CGSize(width:0,height:1),blur:2,color:UIColor.black.withAlphaComponent(0.25).cgColor)
            UIColor.white.setFill();UIBezierPath(roundedRect:pill,cornerRadius:pillHeight/2).fill()
            context.cgContext.setShadow(offset:.zero,blur:0,color:nil)
            (time as NSString).draw(at:CGPoint(x:pill.minX+overlap+(pillWidth-overlap-timeSize.width)/2,y:pill.midY-timeSize.height/2),withAttributes:timeAttrs)
        }
        context.cgContext.setShadow(offset:CGSize(width:0,height:1),blur:3,color:UIColor.black.withAlphaComponent(0.3).cgColor)
        (selected ? UIColor.systemOrange : UIColor.white).setFill();UIBezierPath(ovalIn:ring).fill()
        context.cgContext.setShadow(offset:.zero,blur:0,color:nil)
        UIColor(red:0.275,green:0.35,blue:0.85,alpha:1).setFill();UIBezierPath(ovalIn:ring.insetBy(dx:2,dy:2)).fill()
        let label=text as NSString
        let attrs:[NSAttributedString.Key:Any]=[.font:UIFont.monospacedDigitSystemFont(ofSize:text.count>2 ? 9 : (selected ? 13 : 11),weight:.bold),.foregroundColor:UIColor.white]
        let size=label.size(withAttributes:attrs)
        label.draw(at:CGPoint(x:ring.midX-size.width/2,y:ring.midY-size.height/2),withAttributes:attrs)
    }
}
private func activityFlagImage(_ text:String,selected:Bool,cluster:Bool=false)->UIImage {
    let width:CGFloat=cluster ? 36 : (selected ? 34 : 28),height:CGFloat=selected ? 36 : 32
    return UIGraphicsImageRenderer(size:CGSize(width:width+8,height:height+6)).image { context in
        let body=CGRect(x:4,y:3,width:width,height:height-9)
        let path=UIBezierPath(roundedRect:body,cornerRadius:8)
        path.move(to:CGPoint(x:body.midX-4,y:body.maxY-1));path.addLine(to:CGPoint(x:body.midX,y:height+2));path.addLine(to:CGPoint(x:body.midX+4,y:body.maxY-1));path.close()
        context.cgContext.setShadow(offset:CGSize(width:0,height:1),blur:3,color:UIColor.black.withAlphaComponent(0.25).cgColor)
        // Use the light accent's deeper tone for white-number contrast in both appearances.
        UIColor(red:0.275,green:0.35,blue:0.85,alpha:1).setFill();path.fill()
        context.cgContext.setShadow(offset:.zero,blur:0,color:nil)
        (selected ? UIColor.systemOrange : UIColor.white.withAlphaComponent(0.9)).setStroke();path.lineWidth=selected ? 2.5 : 1;path.stroke()
        let label=(cluster ? "×"+text : text) as NSString
        let attrs:[NSAttributedString.Key:Any]=[.font:UIFont.monospacedDigitSystemFont(ofSize:12,weight:.bold),.foregroundColor:UIColor.white]
        let size=label.size(withAttributes:attrs)
        label.draw(at:CGPoint(x:body.midX-size.width/2,y:body.midY-size.height/2),withAttributes:attrs)
    }
}
private final class ActivityFlagView:MKAnnotationView {
    // A numbered badge sits on its route point; only the legacy flag-style views are moved clear of people bubbles.
    var isBadge=false
    func place(offset:CGPoint) {
        if centerOffset != offset {centerOffset=offset}
    }
    override func point(inside point:CGPoint,with event:UIEvent?)->Bool {bounds.insetBy(dx:-6,dy:-6).contains(point)}
}
private func activityAnnotationView(_ map:MKMapView,_ annotation:MKAnnotation)->MKAnnotationView? {
    let pins:[JourneyPin]
    let clustered:Bool
    if let cluster=annotation as? MKClusterAnnotation {
        pins=cluster.memberAnnotations.compactMap{$0 as? JourneyPin};clustered=true
        guard !pins.isEmpty,pins.allSatisfy({$0.metadata["kind"] as? String == "step"}) else {return nil}
    }else if let pin=annotation as? JourneyPin,pin.metadata["kind"] as? String == "step" {pins=[pin];clustered=false}
    else {return nil}
    let reuse=clustered ? "activity-cluster" : "activity-flag"
    let view=map.dequeueReusableAnnotationView(withIdentifier:reuse) ?? ActivityFlagView(annotation:annotation,reuseIdentifier:reuse)
    view.annotation=annotation
    let selected=pins.contains{$0.metadata["selected"] as? Bool == true}
    view.image=clustered ? activityFlagImage(String(pins.count),selected:selected,cluster:true) : activityBadgeImage(pins[0].metadata["label"] as? String ?? "",selected:selected,time:pins[0].metadata["time"] as? String ?? "")
    // The badge is centred on its point on the line; only a (legacy) cluster flag hangs above its point.
    // The badge is centred on its point on the line; with a time pill the image is wider, so shift it to keep the number on the point.
    let circle:CGFloat=selected ? 28 : 22
    (view as? ActivityFlagView)?.isBadge = !clustered
    (view as? ActivityFlagView)?.place(offset:clustered ? CGPoint(x:0,y:-(view.image?.size.height ?? 0)/2+4) : CGPoint(x:((view.image?.size.width ?? 0)/2)-(4+circle/2),y:0))
    // No clustering: merging numbers into "×2" hid the order of the day.
    view.clusteringIdentifier=nil
    view.collisionMode = .circle
    // Source flags must remain clusterable. The resulting cluster badge must not be culled by the avatar.
    // Every number stays visible: the order of the day is the point of them.
    view.displayPriority = .required
    view.zPriority = .max;view.selectedZPriority = .max
    view.canShowCallout=false;view.isAccessibilityElement=true
    view.accessibilityTraits=selected ? [.button,.selected] : .button
    view.accessibilityLabel=clustered ? "\(pins.count) activities. Zoom in to reveal activities" : pins[0].title
    return view
}
// The same spinning ring and route glyph as the web LoadingMark, so an embedded
// map shows the app's standard loading image instead of a row of loading text.
private final class MapLoadingMarkView:UIView {
    private let track=CAShapeLayer()
    private let ring=CAShapeLayer()
    private let glyph=CAShapeLayer()
    override init(frame:CGRect) {
        super.init(frame:frame)
        backgroundColor = .secondarySystemBackground
        layer.cornerRadius=36;layer.shadowColor=UIColor.black.cgColor
        layer.shadowOpacity=0.16;layer.shadowRadius=8;layer.shadowOffset=CGSize(width:0,height:4)
        track.fillColor=nil;track.lineWidth=3;track.opacity=0.45
        ring.fillColor=nil;ring.lineWidth=3;ring.lineCap = .round;ring.strokeStart=0;ring.strokeEnd=0.78
        glyph.fillColor=nil;glyph.lineWidth=2.4;glyph.lineCap = .round;glyph.lineJoin = .round
        for shape in [track,ring,glyph] {layer.addSublayer(shape)}
        isUserInteractionEnabled=false
        isAccessibilityElement=true
        accessibilityLabel="Loading"
        accessibilityTraits = .updatesFrequently
    }
    required init?(coder:NSCoder){fatalError("init(coder:) has not been implemented")}
    override func layoutSubviews() {
        super.layoutSubviews()
        let accent=brandAccent.resolvedColor(with:traitCollection).cgColor
        track.strokeColor=UIColor.systemGray3.resolvedColor(with:traitCollection).cgColor
        ring.strokeColor=accent;glyph.strokeColor=accent
        let ringRect=bounds.insetBy(dx:6,dy:6)
        track.path=UIBezierPath(ovalIn:ringRect).cgPath;ring.path=track.path
        track.frame=bounds;ring.frame=bounds
        let side=min(bounds.width,bounds.height)*0.4
        let ox=(bounds.width-side)/2,oy=(bounds.height-side)/2
        let point={(x:CGFloat,y:CGFloat) in CGPoint(x:ox+x*side/28,y:oy+y*side/28)}
        let path=UIBezierPath()
        path.move(to:point(5,22));path.addLine(to:point(8,22))
        path.addCurve(to:point(16,14),controlPoint1:point(8,17.58),controlPoint2:point(11.58,14))
        path.addLine(to:point(16,6))
        path.move(to:point(10.5,11.5));path.addLine(to:point(16,6));path.addLine(to:point(21.5,11.5))
        glyph.path=path.cgPath;glyph.frame=bounds
    }
    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil,ring.animation(forKey:"spin")==nil {
            let spin=CABasicAnimation(keyPath:"transform.rotation")
            spin.fromValue=0;spin.toValue=CGFloat.pi*2;spin.duration=1.1;spin.repeatCount = .infinity
            ring.add(spin,forKey:"spin")
        } else if window == nil {ring.removeAnimation(forKey:"spin")}
    }
}
// Keep the selected historical position visible over route markers.
private func playbackMarker(_ pin:JourneyPin)->MKAnnotationView {
    let view=MKMarkerAnnotationView(annotation:pin,reuseIdentifier:nil)
    view.markerTintColor = .systemOrange
    view.zPriority = .max
    view.glyphImage=UIImage(systemName:"person.fill")
    view.titleVisibility = .visible
    view.displayPriority = .required
    view.canShowCallout=false
    view.isAccessibilityElement=true
    view.accessibilityLabel=pin.title ?? "Position at selected time"
    return view
}
private func segmentMarker(_ pin:JourneyPin)->MKAnnotationView {
    let marker=MKMarkerAnnotationView(annotation:pin,reuseIdentifier:nil)
    marker.markerTintColor=hexColor(pin.metadata["color"])
    marker.glyphImage=UIImage(systemName:"flag.fill")
    marker.titleVisibility = .visible
    marker.displayPriority = .required
    marker.canShowCallout=true
    return marker
}
private func pinID(_ pin:[String:Any])->String {
    if let id=pin["id"] as? String,!id.isEmpty {return id}
    let point=(pin["point"] as? [Double] ?? []).map{String($0)}.joined(separator:",")
    return [pin["kind"] as? String ?? "",point,pin["title"] as? String ?? "",pin["photoID"] as? String ?? "",pin["journeyID"] as? String ?? ""].joined(separator:"|")
}
private func mapXY(_ c:CLLocationCoordinate2D)->MapXY {let p=MKMapPoint(c);return MapXY(x:p.x,y:p.y)}
// What the web layer asks of the camera on the people map. `command` changes only
// for an explicit request (open the map showing everyone, Show everyone, a chosen
// person); otherwise the map keeps the mode it is in, including free exploring.
private struct CameraIntent {
    let key:String
    let mode:FollowMode
    let command:Int
    let includeRoutes:Bool
    init?(_ value:Any?) {
        guard let options=value as? [String:Any],let key=options["key"] as? String,!key.isEmpty else {return nil}
        self.key=String(key.prefix(120))
        mode=FollowMode(name:options["mode"] as? String,person:options["personId"] as? String)
        command=(options["command"] as? NSNumber)?.intValue ?? 0
        includeRoutes=options["includeRoutes"] as? Bool == true
    }
}
// The native map sits above WebKit. Mirror the place editor's scroll clipping
// without changing the map bounds, so scrolling preserves the camera and pins.
private final class PlaceEditorMapView: MKMapView {
    private var visibleBounds: CGRect?
    private let scrollMask = CAShapeLayer()
    var pickerVisibleBounds: CGRect { visibleBounds ?? bounds }

    func applyScrollClip(_ clip: [String: Any]?) {
        guard let clip, let top = clip["top"] as? Double, let bottom = clip["bottom"] as? Double,
              top > 0 || bottom > 0 else {
            visibleBounds = nil
            layer.mask = nil
            accessibilityElementsHidden = false
            return
        }
        let visible = CGRect(x: 0, y: top, width: bounds.width, height: max(0, bounds.height - top - bottom))
        visibleBounds = visible
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        scrollMask.frame = bounds
        scrollMask.path = UIBezierPath(rect: visible).cgPath
        layer.mask = scrollMask
        CATransaction.commit()
        accessibilityElementsHidden = visible.isEmpty
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        (visibleBounds?.contains(point) ?? true) && super.point(inside: point, with: event)
    }
}

private struct MapContent {
    let routes: [[CLLocationCoordinate2D]]
    let gaps: [[CLLocationCoordinate2D]]
    let estimated: [[CLLocationCoordinate2D]]
    let live: [CLLocationCoordinate2D]
    let pins: [[String:Any]]
    let styled: [StyledRoute]
    let muted: Bool
    let focus:CLLocationCoordinate2D?
    let camera:CameraIntent?
    // The Map overview's density and photos (sent earlier under this key).
    var overview:OverviewData?
    // The number of active filters when the map shows the Map page's controls.
    let layersActive:Int?
    let controls:[String:Any]?
    let mapStyle:String?
    let fitKey:String?
    let showsLocate:Bool
    let locating:Bool
    let playbackID:String?
    let playbackMember:[String:Any]?
    let playbackScope:String?
    let personDay:Bool
    let scope:String?
    let selectedActivity:String?
    let activityPreview:[String:Any]?
    let status:String
    let loading:Bool
    // The saved-place map: tapping the bare map picks a location, and the place's circles frame the view.
    let pickable:Bool
    let pickerPeopleFit:Int
    init(_ options:[AnyHashable:Any]) {
        let isPersonDay=options["personDay"] as? Bool == true
        playbackID=options["playbackID"] as? String
        playbackMember=options["playbackMember"] as? [String:Any]
        playbackScope=options["playbackScope"] as? String
        personDay=isPersonDay
        status=isPersonDay ? String((options["status"] as? String ?? "").prefix(500)) : ""
        loading=isPersonDay && options["loading"] as? Bool == true
        scope=options["scope"] as? String
        pickable=options["pickable"] as? Bool == true
        pickerPeopleFit=options["pickerPeopleFit"] as? Int ?? 0
        selectedActivity=options["selectedActivity"] as? String
        showsLocate=options["locate"] as? Bool == true
        locating=options["locating"] as? Bool == true
        focus=coordinate(options["focus"])
        routes=(options["routes"] as? [[[Double]]] ?? []).prefix(250).map { Array($0.prefix(5000)).compactMap { coordinate($0) } }.filter { $0.count > 1 }
        gaps=(options["gaps"] as? [[[Double]]] ?? []).prefix(250).map { Array($0.prefix(2)).compactMap { coordinate($0) } }.filter { $0.count == 2 }
        estimated=(options["estimated"] as? [[[Double]]] ?? []).prefix(250).map { Array($0.prefix(2000)).compactMap { coordinate($0) } }.filter { $0.count > 1 }
        live=Array((options["live"] as? [[Double]] ?? []).prefix(3000)).compactMap { coordinate($0) }
        pins=Array((options["pins"] as? [[String:Any]] ?? []).prefix(500)).filter { coordinate($0["point"]) != nil }
        styled=(options["styled"] as? [[String:Any]] ?? []).prefix(isPersonDay ? 750 : 60).compactMap { item -> StyledRoute? in
            let points=((item["points"] as? [[Double]]) ?? []).prefix(5000).compactMap { coordinate($0) }
            guard points.count>1 else { return nil }
            let width=(item["width"] as? NSNumber)?.doubleValue ?? 5
            return StyledRoute(coordinates:Array(points),color:(isPersonDay && item["color"] as? String == "accent" ? brandAccent : hexColor(item["color"])).withAlphaComponent(CGFloat(max(0.1,min(1,(item["opacity"] as? NSNumber)?.doubleValue ?? 1)))),width:CGFloat(max(2,min(9,width))),activityID:item["activityID"] as? String)
        }
        if let preview=options["activityPreview"] as? [String:Any],let id=preview["activityID"] as? String,id==selectedActivity,
           pins.contains(where:{$0["activityID"] as? String == id}) {
            activityPreview=["activityID":id,"title":String((preview["title"] as? String ?? "Activity").prefix(160)),"detail":String((preview["detail"] as? String ?? "").prefix(300)),"symbol":String((preview["symbol"] as? String ?? "figure.mixed.cardio").prefix(60))]
        }
        else {activityPreview=nil}
        muted=options["muted"] as? Bool == true
        camera=CameraIntent(options["camera"])
        overview=(options["overview"] as? String).flatMap{overviewData($0)}
        controls=(options["layers"] as? [String:Any])?["controls"] as? [String:Any]
        mapStyle=options["mapStyle"] as? String
        fitKey=(options["fitKey"] as? String).map{String($0.prefix(160))}
        layersActive=((options["layers"] as? [String:Any])?["active"] as? NSNumber).map{max(0,min(9,$0.intValue))}
    }
    // The overview is framed by where the density mostly is, not by every photo.
    var coordinates:[CLLocationCoordinate2D] { routes.flatMap{$0}+estimated.flatMap{$0}+live+styled.flatMap{$0.coordinates}+pins.compactMap { coordinate($0["point"]) }+(overview?.focus ?? [])+ringExtents }
    // A place's circles reach past its pin: the four points just outside the largest one, so framing the content frames the radius.
    private var ringExtents:[CLLocationCoordinate2D] {
        guard let pin=placePin,let c=coordinate(pin["point"]) else {return []}
        let reach=max(pin["radius"] as? Double ?? 0,pin["arrivalRadius"] as? Double ?? 0)*1.3
        guard reach.isFinite,reach>0 else {return []}
        let north=reach/111_320,east=reach/(111_320*max(0.2,cos(c.latitude * .pi/180)))
        return [CLLocationCoordinate2D(latitude:min(90,c.latitude+north),longitude:c.longitude),
                CLLocationCoordinate2D(latitude:max(-90,c.latitude-north),longitude:c.longitude),
                CLLocationCoordinate2D(latitude:c.latitude,longitude:c.longitude+east),
                CLLocationCoordinate2D(latitude:c.latitude,longitude:c.longitude-east)]
    }
    var peoplePins:[[String:Any]] { pins.filter { ($0["kind"] as? String)=="people" } }
    // Everyone on the map, marked with whether the camera should keep them in view
    // (the web layer leaves out a stale position far from everyone else).
    var cameraTargets:[CameraTarget] {
        var targets=peoplePins.compactMap { pin -> CameraTarget? in
            guard let c=coordinate(pin["point"]) else {return nil}
            let members=(pin["members"] as? [[String:Any]] ?? []).compactMap { $0["id"] as? String }
            return CameraTarget(id:pinID(pin),members:members,point:mapXY(c),latitude:c.latitude,fit:pin["fit"] as? Bool ?? true)
        }
        if camera?.includeRoutes == true {
            let all=routes.flatMap{$0}+(overview?.focus ?? [])
            if let south=all.map(\.latitude).min(),let north=all.map(\.latitude).max(),let west=all.map(\.longitude).min(),let east=all.map(\.longitude).max() {
                for (index,c) in [CLLocationCoordinate2D(latitude:south,longitude:west),CLLocationCoordinate2D(latitude:north,longitude:east)].enumerated() {
                    targets.append(CameraTarget(id:"routes:\(index)",members:[],point:mapXY(c),latitude:c.latitude,fit:true))
                }
            }
        }
        return targets
    }
    var placePin:[String:Any]? { pickable ? pins.first { ($0["kind"] as? String) == "place" } : nil }
    var rect:MKMapRect {
        let fitting:[CLLocationCoordinate2D]
        if let pin=placePin,let point=coordinate(pin["point"]) {fitting=[point]+ringExtents}
        else {fitting=focus.map{[$0]} ?? coordinates}
        guard !fitting.isEmpty else { return MKMapRect.world }
        var rect=MKMapRect.null
        for c in fitting { let p=MKMapPoint(c);rect=rect.union(MKMapRect(x:p.x,y:p.y,width:1,height:1)) }
        let middle=fitting[fitting.count/2]
        // A place being edited can be small (a 50 m circle); everything else is framed no tighter than about a kilometre.
        let minimum=(pickable ? 260 : 1200)*MKMapPointsPerMeterAtLatitude(middle.latitude)
        let width=max(rect.width*1.3,minimum),height=max(rect.height*1.3,minimum)
        return MKMapRect(x:rect.midX-width/2,y:rect.midY-height/2,width:width,height:height)
    }
}
// Where the people map was, per account (the key includes the user id), so tab
// changes, remounts and the full-screen map continue from the same camera and
// mode. A new explicit command always wins over a remembered viewport.
private struct CameraMemory {var command:Int;var mode:FollowMode;var camera:MKMapCamera?}
private var cameraMemory:[String:CameraMemory]=[:]

private final class EdgeAvatarButton:UIButton {
    let pointer=CAShapeLayer()
    var personID=""
    override init(frame:CGRect) {
        super.init(frame:frame)
        let path=UIBezierPath()
        path.move(to:CGPoint(x:frame.width-0.5,y:frame.height/2))
        path.addLine(to:CGPoint(x:frame.width-6,y:frame.height/2-5))
        path.addLine(to:CGPoint(x:frame.width-6,y:frame.height/2+5))
        path.close()
        pointer.path=path.cgPath
        pointer.fillColor=UIColor.white.cgColor
        pointer.shadowColor=UIColor.black.cgColor;pointer.shadowOpacity=0.25;pointer.shadowRadius=1.5;pointer.shadowOffset=CGSize(width:0,height:0.5)
        pointer.frame=bounds
        layer.insertSublayer(pointer,at:0)
    }
    required init?(coder:NSCoder){fatalError("init(coder:) unavailable")}
    // A 44 pt touch target around the 40 pt avatar.
    override func point(inside point:CGPoint,with event:UIEvent?)->Bool {bounds.insetBy(dx:-2,dy:-2).contains(point)}
    func point(towards angle:CGFloat) {
        CATransaction.begin();CATransaction.setDisableActions(true)
        pointer.setAffineTransform(CGAffineTransform(rotationAngle:angle))
        CATransaction.commit()
    }
}
private func compassWord(_ angle:CGFloat)->String {
    let words=["east","south-east","south","south-west","west","north-west","north","north-east"]
    var index=Int((angle/(.pi/4)).rounded())%8;if index<0 {index+=8}
    return words[index]
}

// Owns one MKMapView's content: annotations keyed by stable id (moved and
// redrawn in place, never all replaced), overlays rebuilt only when routes
// change, and for the people map the follow camera, off-screen edge avatars, the
// camera controls. Main thread only.
private final class MapCoordinator:NSObject,UIGestureRecognizerDelegate {
    private(set) weak var map:MKMapView?
    private(set) var content:MapContent
    private var planner=CameraPlanner()
    private var activityTapGate=ActivityTapGate()
    private let activityViews=NSHashTable<ActivityFlagView>.weakObjects()
    private var activityFootprints:[String:(size:CGSize,offset:CGPoint)]=[:]
    private var lastFollowed:String?
    private var appliedFocusKey:String?
    var onActivity:((String)->Void)?
    private var appliedCommand:Int?
    private var hasCamera=false
    private var pins:[String:JourneyPin]=[:]
    private var pinData:[String:Data]=[:]
    private var routeKey:Int?
    private(set) var overlayRebuilds=0
    private var liveOverlay:MKPolyline?
    private var fittedDayKey:String?
    private var fittedDayHadRoutes=false
    private var liveSignature:Int?
    private(set) var liveUpdates=0
    private var circles:[String:MKCircle]=[:]
    // Picking a place on the saved-place map (see MapContent.pickable).
    var onPick:((CLLocationCoordinate2D)->Void)?
    private var pickRecognizers:[UIGestureRecognizer]=[]
    private var framedPickerCenter=false
    private var framedPickerPeople=false
    private var appliedPickerPeopleFit=0
    private var lastPickerBubbleTapAt = -Double.infinity
    private var lastPickerBubbleID:String?
    private var placeCentre:CLLocationCoordinate2D?
    private var placeReach:Double=0
    private var indicators:[String:EdgeAvatarButton]=[:]
    private var indicatorData:[String:Data]=[:]
    private var indicatorVersion:[String:Int]=[:]
    private var contentVersion=0
    private var recognizers:[UIGestureRecognizer]=[]
    private var compass:MKCompassButton?
    private let controlTop:CGFloat
    var exclusions:()->[CGRect]={[]}
    var onModeChange:((FollowMode,Int)->Void)?
    // Fixed, so a filter or the date bar appearing never moves the camera.
    let fitPadding:UIEdgeInsets
    // Map overview: density overlays for the current zoom band, clustered photos,
    // the selected photo's highlighted journey and its preview card.
    private var overviewKey:String?
    private var densityLevel:Int?
    private var densityOverlays:[DensityLines]=[]
    private var photoPins:[String:JourneyPin]=[:]
    private var highlight:[HighlightLine]=[]
    private(set) var selectedPhoto:JourneyPin?
    // What MapKit has selected for the preview: the photo itself, or the cluster
    // it was opened from. A tap on the bare map deselects it, which closes the
    // preview either way.
    private var selectedMarker:MKAnnotation?
    private(set) var densityDimmed=false
    private var activityPreviewKey:Data?
    private var statusLabel:UILabel?
    private var loadingMarkView:MapLoadingMarkView?
    private var card:PhotoCard?
    private var cardBottom:NSLayoutConstraint?
    private var locationButton:UIButton?
    private var controlViews:[UIView]=[]
    private var controlsKey:Data?
    private var panelScroll:UIScrollView?
    private var panelID:String?
    private var panelTap:UITapGestureRecognizer?
    private var compassTop:CGFloat?
    private var appliedStyle:String?
    var onToolbarAction:((String)->Void)?
    private let showsLayers:Bool
    // action ("journey" or "photo"), photo id, journey id
    var onPhotoAction:((String,String,String)->Void)?

    init(map:MKMapView,content:MapContent,controlTop:CGFloat,showsLayers:Bool=false) {
        self.map=map;self.content=content;self.controlTop=controlTop;self.showsLayers=showsLayers
        fitPadding=UIEdgeInsets(top:showsLayers ? 64 : 40,left:14,bottom:14,right:54)
        super.init()
    }
    var isPeopleMap:Bool {content.camera != nil}
    var mode:FollowMode {planner.mode}

    private var playbackActivity:String?
    private func highlightPlayback(_ activityID:String?) {
        guard activityID != playbackActivity else {return}
        playbackActivity=activityID
        guard let map else {return}
        for case let line as StyledLine in map.overlays {
            let highlighted=activityID != nil && line.activityID == activityID
            guard highlighted != line.highlighted else {continue}
            line.highlighted=highlighted
            if let renderer=map.renderer(for:line) as? MKPolylineRenderer {
                renderer.lineWidth=line.displayWidth
                renderer.setNeedsDisplay()
            }
        }
    }
    private var playbackPoint:CLLocationCoordinate2D?
    private var playbackTitle:String?
    private func followPlayback(_ point:CLLocationCoordinate2D, on map:MKMapView) {
        var viewport=map.bounds.inset(by:cameraPadding(map))
        if let frame=cardFrame, frame.intersects(viewport) {
            viewport.size.height=max(0,frame.minY-viewport.minY)
        }
        let screen=map.convert(point,toPointTo:map)
        guard let pan=PlaybackCamera.pan(byFollowing:screen,in:viewport) else {return}
        // A jump to another recording can be many map widths away.
        if !map.bounds.contains(screen) {
            map.setCenter(point,animated:false)
        } else {
            let centre=map.convert(map.centerCoordinate,toPointTo:map)
            let target=CGPoint(x:centre.x+pan.x,y:centre.y+pan.y)
            map.setCenter(map.convert(target,toCoordinateFrom:map),animated:false)
        }
    }
    func movePlayback(_ point:CLLocationCoordinate2D?, title:String?, activityID:String?=nil, refresh:Bool=false) {
        guard let map, let id=content.playbackID else {return}
        highlightPlayback(point == nil ? nil : activityID)
        let wasPlaying=playbackPoint != nil
        let redraw=refresh || !wasPlaying || title != playbackTitle
        playbackPoint=point
        playbackTitle=title
        if let point {
            let existing=pins[id]
            let pin=existing ?? JourneyPin()
            pin.coordinate=point
            if redraw || existing == nil {
                let live=content.pins.first {pinID($0)==id}
                guard var member=content.playbackMember ?? (live?["members"] as? [[String:Any]])?.first else {return}
                member.removeValue(forKey:"activity")
                member.removeValue(forKey:"state")
                pin.pinID=id
                pin.metadata=["kind":"people","id":id,"members":[member],"label":title ?? ""]
                pin.title=title
                pin.subtitle=nil
                if existing == nil {pins[id]=pin;map.addAnnotation(pin)}
                else if let view=map.view(for:pin) {configurePeopleView(view,pin)}
            }
            if !refresh {followPlayback(point,on:map)}
            if !wasPlaying {layoutIndicators()}
        } else if wasPlaying, let pin=pins[id] {
            if let live=content.pins.first(where:{pinID($0)==id}), let current=coordinate(live["point"]) {
                pin.metadata=live
                pin.title=live["title"] as? String
                pin.subtitle=live["subtitle"] as? String
                pin.coordinate=current
                if let view=map.view(for:pin) {configurePeopleView(view,pin)}
                pinData.removeValue(forKey:id)
            } else {
                map.removeAnnotation(pin);pins.removeValue(forKey:id);pinData.removeValue(forKey:id)
            }
            layoutIndicators()
        }
    }
    func apply(_ next:MapContent) {
        if content.playbackScope != next.playbackScope || content.playbackID != next.playbackID {movePlayback(nil,title:nil)}
        let scopeChanged=content.scope != next.scope
        content=next
        activityFootprints=[:]
        if next.personDay {
            for pin in next.peoplePins {
                let marker=peopleMarker(pin)
                activityFootprints[pinID(pin)]=(size:marker.image.size,offset:marker.offset)
            }
        }
        if scopeChanged {activityTapGate=ActivityTapGate()}
        if scopeChanged, next.camera != nil {
            // A person/date filter changes content, never the user's viewport.
            planner.resume(.free);lastFollowed=nil
            appliedCommand=next.camera?.command
            hasCamera=true
            modeChanged()
        }
        contentVersion+=1
        guard let map=map else {return}
        var hasher=Hasher()
        for route in next.routes {hasher.combine(route.count);for c in route {hasher.combine(c.latitude);hasher.combine(c.longitude)}}
        hasher.combine(-1)
        for gap in next.gaps {for c in gap {hasher.combine(c.latitude);hasher.combine(c.longitude)}}
        hasher.combine(-2)
        for line in next.estimated {hasher.combine(line.count);for c in line {hasher.combine(c.latitude);hasher.combine(c.longitude)}}
        hasher.combine(next.muted)
        for route in next.styled {hasher.combine(route.activityID);hasher.combine(Double(route.width));hasher.combine(route.color.resolvedColor(with:map.traitCollection));for c in route.coordinates {hasher.combine(c.latitude);hasher.combine(c.longitude)}}
        let key=hasher.finalize()
        if key != routeKey {
            overlayRebuilds+=1
            map.removeOverlays(map.overlays.filter{$0 !== liveOverlay && !($0 is MKCircle || $0 is DensityLines || $0 is HighlightLine || $0 is LivePolyline)})
            for gap in next.gaps {map.addOverlay(GapPolyline(coordinates:gap,count:gap.count))}
            for line in next.estimated {map.addOverlay(EstimatedPolyline(coordinates:line,count:line.count))}
            for line in routeOverlays(next) {
                if let styled=line as? StyledLine {styled.highlighted=playbackActivity != nil && styled.activityID == playbackActivity}
                map.addOverlay(line)
            }
            routeKey=key
        }
        // The live trail changes with every GPS point: replace only this overlay, and only
        // when it really changed, so the recorded day above is never rebuilt.
        let liveKey=LiveOverlaySignature.value(next.live) { ($0.latitude, $0.longitude) }
        if liveKey != liveSignature {
            liveUpdates+=1
            if let old=liveOverlay {map.removeOverlay(old);liveOverlay=nil}
            if next.live.count>1 {
                let line=LivePolyline(coordinates:next.live,count:next.live.count)
                map.addOverlay(line);liveOverlay=line
            }
            liveSignature=liveKey
        }
        // The circle's role is its title: "place" and "arrival" are a saved place's own circles, anything else (a position's accuracy) has none.
        var wantedCircles:[String:(CLLocationCoordinate2D,Double,String?)]=[:]
        for pin in next.pins {
            guard let c=coordinate(pin["point"]) else {continue}
            if let radius=pin["radius"] as? Double,radius.isFinite,radius>0 {wantedCircles["\(c.latitude),\(c.longitude),\(radius)"]=(c,min(radius,100000),(pin["kind"] as? String)=="place" ? "place" : nil)}
            // A Home's arrival and place-name circle (its recognition circle is `radius`): drawn first and dashed, so the recognition circle sits on top.
            if let arrival=pin["arrivalRadius"] as? Double,arrival.isFinite,arrival>0 {wantedCircles["\(c.latitude),\(c.longitude),\(arrival),arrival"]=(c,min(arrival,100000),"arrival")}
        }
        for (key,circle) in circles where wantedCircles[key]==nil {map.removeOverlay(circle);circles.removeValue(forKey:key)}
        for (key,value) in wantedCircles.sorted(by:{$0.value.2=="arrival" && $1.value.2 != "arrival"}) where circles[key]==nil {
            let circle=MKCircle(center:value.0,radius:value.1)
            circle.title=value.2
            circles[key]=circle
            // The arrival circle sits on a lower overlay level, so the recognition circle is above it however the two were added or changed.
            if value.2=="arrival" {map.addOverlay(circle,level:.aboveRoads)} else {map.addOverlay(circle)}
        }

        var seen=Set<String>()
        for metadata in next.pins {
            guard let c=coordinate(metadata["point"]) else {continue}
            let id=pinID(metadata)
            guard seen.insert(id).inserted else {continue}
            if playbackPoint != nil, id==next.playbackID {continue}
            var appearance=metadata;appearance.removeValue(forKey:"point")
            let data=(try? JSONSerialization.data(withJSONObject:appearance,options:[.sortedKeys])) ?? Data()
            if let pin=pins[id] {
                let changed=pinData[id] != data
                if changed && (metadata["kind"] as? String) != "people" {
                    // Rare (a renamed photo or place): replace that one annotation.
                    map.removeAnnotation(pin);pins.removeValue(forKey:id)
                } else {
                    if pin.coordinate.latitude != c.latitude || pin.coordinate.longitude != c.longitude {
                        UIView.animate(withDuration:0.6,delay:0,options:[.curveEaseInOut,.allowUserInteraction,.beginFromCurrentState]) {pin.coordinate=c}
                    }
                    if changed {
                        pin.metadata=metadata;pin.title=metadata["title"] as? String;pin.subtitle=metadata["subtitle"] as? String
                        if let view=map.view(for:pin) {configurePeopleView(view,pin);if next.personDay {view.zPriority = .defaultSelected}}
                        pinData[id]=data
                    }
                    continue
                }
            }
            let pin=JourneyPin();pin.coordinate=c;pin.title=metadata["title"] as? String;pin.subtitle=metadata["subtitle"] as? String;pin.metadata=metadata;pin.pinID=id
            pins[id]=pin;pinData[id]=data
            map.addAnnotation(pin)
        }
        if let point=playbackPoint, let id=next.playbackID {
            seen.insert(id)
            movePlayback(point,title:playbackTitle,activityID:playbackActivity,refresh:true)
        }
        for (id,pin) in pins where !seen.contains(id) {map.removeAnnotation(pin);pins.removeValue(forKey:id);pinData.removeValue(forKey:id)}
        // A person's day changed: bring it into view once (see DayFit). Not for the people map.
        let dayHasRoutes = !(next.routes.isEmpty && next.estimated.isEmpty && next.live.isEmpty)
        if !isPeopleMap, DayFit.shouldFit(key:next.fitKey,applied:fittedDayKey,appliedWithRoutes:fittedDayHadRoutes,hasRoutes:dayHasRoutes,hasPins:!next.pins.isEmpty) {
            map.setVisibleMapRect(next.rect,edgePadding:UIEdgeInsets(top:38,left:25,bottom:38,right:25),animated:fittedDayKey != nil)
            fittedDayKey=next.fitKey;fittedDayHadRoutes=dayHasRoutes
        }
        if next.personDay, next.focus != nil, next.fitKey != appliedFocusKey {
            planner.resume(.free);lastFollowed=nil
            map.setVisibleMapRect(next.rect,edgePadding:fitPadding,animated:true)
            hasCamera=true;appliedFocusKey=next.fitKey;modeChanged()
        }
        if let id=lastFollowed,!next.cameraTargets.contains(where:{$0.members.contains(id)}) {
            lastFollowed=nil;planner.resume(.free);modeChanged()
        }
        applyOverview(next.overview)
        let previewKey=next.activityPreview.flatMap{try? JSONSerialization.data(withJSONObject:$0,options:[.sortedKeys])}
        if previewKey != activityPreviewKey {
            activityPreviewKey=previewKey
            if let preview=next.activityPreview {showCard(preview)}
            else if selectedPhoto == nil {hideCard(animated:false)}
        }
        updateLocationButton(next.showsLocate && showsLayers)
        if next.pickable {installPicker();framePlace(next)}
        if let style=next.mapStyle,style != appliedStyle {applyMapStyle(map,style);appliedStyle=style}
        updateMapControls(next.controls)
        if isPeopleMap {installControls();applyIntent();plan();layoutIndicators();updateLocationButton(next.showsLocate && showsLayers)}
        layoutStatus()
        layoutActivityFlags()
    }
    // MARK: Overview
    // Replaced only when the overview key changes, never on a location update.
    private func applyOverview(_ data:OverviewData?) {
        guard let map=map,data?.key != overviewKey else {return}
        overviewKey=data?.key
        clearSelection(animated:false)
        map.removeOverlays(densityOverlays);densityOverlays=[];densityLevel=nil
        map.removeAnnotations(Array(photoPins.values));photoPins=[:]
        guard let data=data else {return}
        var added:[JourneyPin]=[]
        for metadata in data.photos {
            guard let c=coordinate(metadata["point"]) else {continue}
            let pin=JourneyPin();pin.coordinate=c;pin.metadata=metadata;pin.pinID=pinID(metadata);pin.isOverviewPhoto=true
            pin.title=(metadata["journeyTitle"] as? String).flatMap{$0.isEmpty ? nil : $0} ?? metadata["title"] as? String
            guard photoPins[pin.pinID]==nil else {continue}
            photoPins[pin.pinID]=pin;added.append(pin)
        }
        map.addAnnotations(added)
        updateDensity()
    }
    // One zoom band of the density at a time; switching adds or removes at most
    // five overlays.
    func updateDensity() {
        guard let map=map,let data=content.overview,map.bounds.width>1 else {return}
        let latitude=map.centerCoordinate.latitude
        let metresPerPoint=map.visibleMapRect.size.width/MKMapPointsPerMeterAtLatitude(abs(latitude)<85 ? latitude : 0)/Double(map.bounds.width)
        let level=DensityLevels.choose(cells:data.cells,metresPerPoint:metresPerPoint)
        guard level != densityLevel else {return}
        densityLevel=level
        map.removeOverlays(densityOverlays)
        densityOverlays=level.map{data.levels[$0]} ?? []
        for overlay in densityOverlays {map.addOverlay(overlay,level:.aboveRoads)}
    }
    private func setDensityDimmed(_ dimmed:Bool) {
        guard dimmed != densityDimmed,let map=map else {return}
        densityDimmed=dimmed
        for overlay in densityOverlays {
            guard let renderer=map.renderer(for:overlay) else {continue}
            renderer.alpha=dimmed ? 0.3 : 1;renderer.setNeedsDisplay()
        }
    }
    // First tap on a photo: highlight exactly its journey (when its route is
    // known; nothing is invented otherwise), dim the density and preview it.
    func select(photo pin:JourneyPin,from marker:MKAnnotation?=nil) {
        guard let map=map,pin.isOverviewPhoto else {return}
        selectedPhoto=pin;selectedMarker=marker ?? pin
        map.removeOverlays(highlight);highlight=[]
        let journeyID=pin.metadata["journeyID"] as? String ?? ""
        var rect=MKMapRect.null
        for segment in content.overview?.routes[journeyID] ?? [] where segment.count>1 {
            let casing=HighlightLine(coordinates:segment,count:segment.count);casing.casing=true
            let line=HighlightLine(coordinates:segment,count:segment.count)
            highlight.append(contentsOf:[casing,line]);rect=rect.union(line.boundingMapRect)
        }
        for line in highlight {map.addOverlay(line,level:.aboveLabels)}
        setDensityDimmed(!highlight.isEmpty)
        showCard(pin.metadata)
        // Keep the camera unless the journey is out of view, and never chase an
        // enormous one (HighlightCamera).
        let insets=UIEdgeInsets(top:60,left:16,bottom:(card?.bounds.height ?? 150)+28,right:16)
        if !rect.isNull,let visible=box(in:map.bounds.inset(by:insets)),
           let target=HighlightCamera.target(route:MapBox(minX:rect.minX,minY:rect.minY,width:rect.width,height:rect.height),visible:visible) {
            if isPeopleMap,planner.userMoved() {modeChanged()}
            map.setVisibleMapRect(MKMapRect(x:target.minX,y:target.minY,width:target.width,height:target.height),edgePadding:insets,animated:!UIAccessibility.isReduceMotionEnabled)
        }
    }
    // MapKit deselects on a tap on the bare map. Selecting another photo also
    // deselects first, so wait a turn before treating it as a dismissal.
    func deselected(_ annotation:MKAnnotation?) {
        guard let marker=annotation,marker===selectedMarker else {return}
        DispatchQueue.main.async { [weak self] in
            guard let self=self,self.selectedMarker===marker,self.map?.selectedAnnotations.contains(where:{$0===marker}) != true else {return}
            self.clearSelection(animated:true)
        }
    }
    // A cluster zooms in to its photos; photos too close to separate preview the first.
    func open(cluster:MKClusterAnnotation) {
        guard let map=map else {return}
        let members=cluster.memberAnnotations.compactMap{$0 as? JourneyPin}
        if !members.isEmpty,members.allSatisfy({$0.metadata["kind"] as? String == "step"}) {openActivities(members,cluster:cluster);return}
        guard let first=members.first else {map.deselectAnnotation(cluster,animated:false);return}
        var rect=MKMapRect.null
        for member in members {let p=MKMapPoint(member.coordinate);rect=rect.union(MKMapRect(x:p.x,y:p.y,width:1,height:1))}
        let spread=max(rect.width,rect.height)/MKMapPointsPerMeterAtLatitude(first.coordinate.latitude)
        // The cluster stays selected while its first photo is previewed.
        if spread<40 || map.camera.centerCoordinateDistance<500 {select(photo:first,from:cluster);return}
        map.deselectAnnotation(cluster,animated:false)
        if isPeopleMap,planner.userMoved() {modeChanged()}
        map.setVisibleMapRect(rect,edgePadding:UIEdgeInsets(top:80,left:60,bottom:80,right:60),animated:!UIAccessibility.isReduceMotionEnabled)
    }
    private func openActivities(_ members:[JourneyPin],cluster:MKClusterAnnotation) {
        let allowed=Set(content.pins.filter{$0["kind"] as? String == "step"}.compactMap{$0["activityID"] as? String})
        let members=members.filter{($0.metadata["activityID"] as? String).map{allowed.contains($0)} == true}
        guard let map=map,let first=members.first else {return}
        map.deselectAnnotation(cluster,animated:false)
        var rect=MKMapRect.null
        for pin in members {let p=MKMapPoint(pin.coordinate);rect=rect.union(MKMapRect(x:p.x,y:p.y,width:1,height:1))}
        // All activity clusters use the same zoom action, regardless of count.
        // The minimum bounds repeated taps at native maximum detail; no coordinates move.
        let ratio=Double(map.bounds.width/max(1,map.bounds.height))
        let minimum=12*MKMapPointsPerMeterAtLatitude(first.coordinate.latitude)
        let width=ActivityClusterZoom.span(current:map.visibleMapRect.width,spread:max(rect.width,rect.height*ratio),minimum:minimum)
        let height=width/max(0.1,ratio)
        let target=MKMapRect(x:rect.midX-width/2,y:rect.midY-height/2,width:width,height:height)
        if planner.userMoved() {modeChanged()}
        map.setVisibleMapRect(target,animated:!UIAccessibility.isReduceMotionEnabled)
    }
    func clearSelection(animated:Bool) {
        guard selectedPhoto != nil || card != nil || !highlight.isEmpty else {return}
        if let marker=selectedMarker {map?.deselectAnnotation(marker,animated:animated)}
        selectedPhoto=nil;selectedMarker=nil
        map?.removeOverlays(highlight);highlight=[]
        setDensityDimmed(false)
        hideCard(animated:animated)
    }
    private func showCard(_ metadata:[String:Any]) {
        guard let map=map else {return}
        let card=self.card ?? {
            let created=PhotoCard(frame:.zero)
            created.translatesAutoresizingMaskIntoConstraints=false
            map.addSubview(created)
            let bottom=created.bottomAnchor.constraint(equalTo:map.bottomAnchor,constant:-12)
            let width=created.widthAnchor.constraint(equalTo:map.widthAnchor,constant:-24);width.priority = .defaultHigh
            NSLayoutConstraint.activate([bottom,width,created.centerXAnchor.constraint(equalTo:map.centerXAnchor),created.widthAnchor.constraint(lessThanOrEqualToConstant:440),
                created.leadingAnchor.constraint(greaterThanOrEqualTo:map.leadingAnchor,constant:12),created.topAnchor.constraint(greaterThanOrEqualTo:map.topAnchor,constant:56)])
            created.closeButton.addAction(UIAction{[weak self] _ in if self?.content.activityPreview != nil {self?.hideCard(animated:false);self?.onToolbarAction?("pday:clear:"+(self?.content.activityPreview?["activityID"] as? String ?? ""))}else{self?.clearSelection(animated:true)}},for:.touchUpInside)
            created.journeyButton.addAction(UIAction{[weak self] _ in if self?.content.activityPreview != nil {self?.onToolbarAction?("pday:open:"+(self?.content.activityPreview?["activityID"] as? String ?? ""))}else{self?.photoAction("journey")}},for:.touchUpInside)
            created.photoButton.addAction(UIAction{[weak self] _ in self?.photoAction("photo")},for:.touchUpInside)
            self.card=created;self.cardBottom=bottom
            created.alpha=0
            return created
        }()
        card.show(metadata)
        map.bringSubviewToFront(card)
        map.layoutIfNeeded()
        // Keep Apple's logo and Legal link visible above the card.
        map.layoutMargins.bottom=card.bounds.height+12
        if card.alpha<1 {
            card.transform=UIAccessibility.isReduceMotionEnabled ? .identity : CGAffineTransform(translationX:0,y:24)
            UIView.animate(withDuration:UIAccessibility.isReduceMotionEnabled ? 0.01 : 0.28,delay:0,usingSpringWithDamping:0.86,initialSpringVelocity:0,options:[.allowUserInteraction]) {card.alpha=1;card.transform = .identity}
        }
        UIAccessibility.post(notification:.layoutChanged,argument:card.titleLabel)
        layoutIndicators()
    }
    private func hideCard(animated:Bool) {
        guard let card=card else {return}
        map?.layoutMargins.bottom=0
        let finish={card.alpha=0;card.transform=UIAccessibility.isReduceMotionEnabled ? .identity : CGAffineTransform(translationX:0,y:24)}
        if animated {UIView.animate(withDuration:0.2,animations:finish)} else {finish()}
        layoutIndicators()
    }
    private var cardFrame:CGRect? {card.flatMap{$0.alpha>0.01 ? $0.frame : nil}}
    private func photoAction(_ action:String) {
        guard let pin=selectedPhoto,let photoID=pin.metadata["photoID"] as? String,let journeyID=pin.metadata["journeyID"] as? String else {return}
        onPhotoAction?(action,photoID,journeyID)
    }
    // MARK: Map page controls (embedded map only)
    private func updateLocationButton(_ visible:Bool) {
        guard let map=map else {return}
        guard visible else {locationButton?.removeFromSuperview();locationButton=nil;return}
        let button=locationButton ?? {
            let button=UIButton(type:.system)
            button.backgroundColor = .secondarySystemBackground
            button.tintColor = .label
            button.layer.cornerRadius=22
            button.layer.shadowOpacity=0.15;button.layer.shadowRadius=4
            button.setImage(UIImage(systemName:"location",withConfiguration:UIImage.SymbolConfiguration(pointSize:16,weight:.regular)),for:.normal)
            button.accessibilityLabel="Show my location"
            button.addAction(UIAction{[weak self,weak button] _ in
                button?.backgroundColor=brandAccent;button?.tintColor=onBrandAccent
                self?.onToolbarAction?("locate")
            },for:.touchUpInside)
            map.addSubview(button);locationButton=button
            return button
        }()
        let active=content.locating || (content.camera != nil && planner.mode.personID == "self")
        button.backgroundColor=active ? brandAccent : .secondarySystemBackground
        button.tintColor=active ? onBrandAccent : .label
        button.setImage(UIImage(systemName:active ? "location.fill" : "location",withConfiguration:UIImage.SymbolConfiguration(pointSize:16,weight:.regular)),for:.normal)
        button.isEnabled = !content.locating
        button.accessibilityValue=content.locating ? "Locating" : active ? "Following you" : nil
        button.accessibilityTraits=active ? [.button,.selected] : [.button]
        button.frame=CGRect(x:map.bounds.width-56,y:max(12,map.bounds.height-map.safeAreaInsets.bottom-64-(cardFrame.map{$0.height+12} ?? 0)),width:44,height:44)
        map.bringSubviewToFront(button)
    }

    // Direct MapKit subviews: only these controls intercept touches. No full-map
    // container, modal, snapshot or web z-index, so the map keeps its gestures.
    // The accent means "applied now", and only inside a panel; see lib/mapToolbar.js.
    private func updateMapControls(_ controls:[String:Any]?) {
        guard showsLayers,let map=map else {return}
        let traits=map.traitCollection
        let key=try? JSONSerialization.data(withJSONObject:["controls":controls ?? [:],"width":map.bounds.width,"height":map.bounds.height,"safeTop":map.safeAreaInsets.top,"type":traits.preferredContentSizeCategory.rawValue,"dark":traits.userInterfaceStyle == .dark],options:[.sortedKeys])
        guard key != controlsKey else {return}
        controlsKey=key
        let offset=panelScroll?.contentOffset
        let previousPanel=panelID
        controlViews.forEach{$0.removeFromSuperview()};controlViews=[];panelScroll=nil;panelID=nil
        guard let controls=controls,let layersItem=controls["layers"] as? [String:Any] else {return}
        installCompass()
        let top=max(12,map.safeAreaInsets.top)
        let filtersItem=controls["filters"] as? [String:Any]
        let filters=filtersItem.map{pill($0,badge:($0["count"] as? NSNumber)?.intValue ?? 0)}
        let layers=pill(layersItem,badge:0,dot:layersItem["changed"] as? Bool == true)
        let fit=CGSize(width:max(120,map.bounds.width-24),height:200)
        let frames=mapControlFrames(width:map.bounds.width,top:top,filtersWidth:filters?.sizeThatFits(fit).width,layersWidth:layers.sizeThatFits(fit).width,height:max(filters?.sizeThatFits(fit).height ?? 44,layers.sizeThatFits(fit).height))
        if let filters=filters,let frame=frames.filters {
            filters.frame=frame;positionBadge(filters)
            map.addSubview(filters);controlViews.append(filters)
        }
        layers.frame=frames.layers;positionBadge(layers)
        map.addSubview(layers);controlViews.append(layers)
        if let expand=map.viewWithTag(mapExpandTag) {expand.frame=frames.expand;map.bringSubviewToFront(expand)}
        compassTop=frames.compassTop
        if let date=controls["date"] as? [String:Any] {
            let bar=dateBar(date,maxWidth:frames.dateMaxWidth)
            bar.frame.origin=CGPoint(x:12,y:frames.dateTop)
            map.addSubview(bar);controlViews.append(bar)
        }
        if let panel=controls["panel"] as? [String:Any] {
            installPanelTap()
            let id=panel["id"] as? String
            let card=panelCard(panel,y:frames.leftColumn)
            map.addSubview(card);controlViews.append(card)
            panelID=id
            if id==previousPanel,let offset=offset {panelScroll?.contentOffset=offset}
            else if !UIAccessibility.isReduceMotionEnabled {card.alpha=0;UIView.animate(withDuration:0.18){card.alpha=1}}
            if id != previousPanel {UIAccessibility.post(notification:.layoutChanged,argument:card)}
        }
        layoutControls()
        controlViews.forEach{map.bringSubviewToFront($0)}
    }
    private func chipFont()->UIFont {UIFontMetrics(forTextStyle:.subheadline).scaledFont(for:.systemFont(ofSize:14,weight:.semibold))}
    private func capsule(_ item:[String:Any],background:UIColor,foreground:UIColor,trailing:CGFloat=0)->UIButton {
        var style=UIButton.Configuration.filled()
        style.baseBackgroundColor=background;style.baseForegroundColor=foreground
        style.cornerStyle = .capsule
        style.title=item["text"] as? String
        if let symbol=item["symbol"] as? String {style.image=UIImage(systemName:symbol,withConfiguration:UIImage.SymbolConfiguration(textStyle:.subheadline))}
        style.imagePadding=6
        style.titleLineBreakMode = .byTruncatingTail
        style.contentInsets=NSDirectionalEdgeInsets(top:6,leading:13,bottom:6,trailing:13+trailing)
        let font=chipFont()
        style.titleTextAttributesTransformer=UIConfigurationTextAttributesTransformer { attributes in
            var updated=attributes;updated.font=font;return updated
        }
        let button=UIButton(configuration:style)
        button.accessibilityLabel=item["label"] as? String
        button.isEnabled=item["disabled"] as? Bool != true
        let id=item["id"] as? String ?? ""
        button.addAction(UIAction{[weak self] _ in self?.onToolbarAction?(id)},for:.touchUpInside)
        return button
    }
    private func pill(_ item:[String:Any],badge:Int,dot:Bool=false)->UIButton {
        let size=ceil(chipFont().lineHeight)+3
        let button=capsule(item,background:UIColor.secondarySystemBackground.withAlphaComponent(0.96),foreground:.label,trailing:badge>0 ? size+6 : dot ? 14 : 0)
        button.layer.shadowColor=UIColor.black.cgColor;button.layer.shadowOpacity=0.16
        button.layer.shadowRadius=4;button.layer.shadowOffset=CGSize(width:0,height:1)
        button.accessibilityValue=(item["expanded"] as? Bool).map { $0 ? "Expanded" : "Collapsed" }
        if badge>0 || dot {
            let mark=UILabel(frame:CGRect(x:0,y:0,width:badge>0 ? size : 8,height:badge>0 ? size : 8))
            mark.backgroundColor=brandAccent;mark.textColor=onBrandAccent;mark.textAlignment = .center
            mark.font=UIFontMetrics(forTextStyle:.caption2).scaledFont(for:.systemFont(ofSize:12,weight:.bold))
            mark.text=badge>0 ? String(badge) : nil
            mark.layer.cornerRadius=mark.frame.height/2;mark.clipsToBounds=true
            mark.isUserInteractionEnabled=false;mark.isAccessibilityElement=false;mark.tag=mapMarkTag
            button.addSubview(mark)
        }
        return button
    }
    private func positionBadge(_ button:UIButton) {
        guard let mark=button.viewWithTag(mapMarkTag) else {return}
        mark.frame.origin=CGPoint(x:button.bounds.width-mark.frame.width-11,y:(button.bounds.height-mark.frame.height)/2)
    }
    private func iconButton(_ item:[String:Any])->UIButton {
        let button=UIButton(type:.system)
        button.setImage(UIImage(systemName:item["symbol"] as? String ?? "chevron.right",withConfiguration:UIImage.SymbolConfiguration(textStyle:.subheadline,scale:.medium)),for:.normal)
        button.tintColor = .label
        button.accessibilityLabel=item["label"] as? String
        button.isEnabled=item["disabled"] as? Bool != true
        let id=item["id"] as? String ?? ""
        button.addAction(UIAction{[weak self] _ in self?.onToolbarAction?(id)},for:.touchUpInside)
        return button
    }
    private func dateBar(_ date:[String:Any],maxWidth:CGFloat)->UIView {
        let bar=UIView()
        bar.backgroundColor=UIColor.secondarySystemBackground.withAlphaComponent(0.96)
        bar.layer.shadowColor=UIColor.black.cgColor;bar.layer.shadowOpacity=0.16
        bar.layer.shadowRadius=4;bar.layer.shadowOffset=CGSize(width:0,height:1)
        let label=UILabel()
        label.text=date["label"] as? String;label.font=chipFont();label.adjustsFontForContentSizeCategory=true;label.textColor = .label
        label.lineBreakMode = .byTruncatingTail
        label.accessibilityLabel=date["accessibilityLabel"] as? String
        var items:[(view:UIView,width:CGFloat)]=[]
        if let previous=date["previous"] as? [String:Any] {items.append((iconButton(previous),44))}
        items.append((label,ceil(label.intrinsicContentSize.width)+4))
        if let next=date["next"] as? [String:Any] {items.append((iconButton(next),44))}
        if let today=date["today"] as? [String:Any] {
            let button=UIButton(type:.system)
            button.setTitle(today["text"] as? String,for:.normal);button.titleLabel?.font=chipFont();button.tintColor=brandAccent
            button.accessibilityLabel=today["label"] as? String
            let id=today["id"] as? String ?? ""
            button.addAction(UIAction{[weak self] _ in self?.onToolbarAction?(id)},for:.touchUpInside)
            items.append((button,max(44,button.intrinsicContentSize.width+12)))
        }
        if let clear=date["clear"] as? [String:Any] {items.append((iconButton(clear),44))}
        let height=max(44,ceil(chipFont().lineHeight)+12)
        // The label gives way, so the arrows stay on screen at the largest text sizes.
        let spare=items.reduce(0){$0+$1.width}-maxWidth
        var x:CGFloat=0
        for item in items {
            let width=item.view===label ? max(44,item.width-max(0,spare)) : item.width
            item.view.frame=CGRect(x:x,y:0,width:width,height:height)
            bar.addSubview(item.view);x+=width
        }
        bar.frame=CGRect(x:0,y:0,width:x,height:height)
        bar.layer.cornerRadius=height/2
        bar.accessibilityLabel="Selected day"
        return bar
    }
    private func panelCard(_ panel:[String:Any],y:CGFloat)->UIView {
        guard let map=map else {return UIView()}
        let width=max(44,map.bounds.width-24)
        let inner=width-28
        let card=UIVisualEffectView(effect:UIBlurEffect(style:.systemThickMaterial))
        card.layer.cornerRadius=18;card.clipsToBounds=true
        let scroll=UIScrollView()
        scroll.alwaysBounceVertical=false
        let title=UILabel()
        title.text=panel["title"] as? String
        title.font=UIFont.preferredFont(forTextStyle:.headline);title.adjustsFontForContentSizeCategory=true
        title.accessibilityTraits = .header
        let headerHeight=max(44,ceil(title.font.lineHeight)+8)
        var trailing=width-6
        let close=iconButton(["id":"panel:close","label":"Close \(panel["title"] as? String ?? "panel")","symbol":"xmark"])
        trailing-=44;close.frame=CGRect(x:trailing,y:2,width:44,height:headerHeight)
        scroll.addSubview(close)
        if let reset=panel["reset"] as? [String:Any] {
            let button=UIButton(type:.system)
            button.setTitle(reset["text"] as? String,for:.normal);button.titleLabel?.font=chipFont();button.tintColor=brandAccent
            button.accessibilityLabel=reset["label"] as? String
            let id=reset["id"] as? String ?? ""
            button.addAction(UIAction{[weak self] _ in self?.onToolbarAction?(id)},for:.touchUpInside)
            let needed=max(44,button.intrinsicContentSize.width+12)
            trailing-=needed;button.frame=CGRect(x:trailing,y:2,width:needed,height:headerHeight)
            scroll.addSubview(button)
        }
        title.frame=CGRect(x:14,y:2,width:max(44,trailing-20),height:headerHeight)
        scroll.addSubview(title)
        var cursor=headerHeight+2
        for section in panel["sections"] as? [[String:Any]] ?? [] {
            let heading=UILabel()
            heading.text=section["label"] as? String
            heading.font=UIFont.preferredFont(forTextStyle:.caption1);heading.adjustsFontForContentSizeCategory=true
            heading.textColor = .secondaryLabel;heading.accessibilityTraits = .header
            let headingHeight=ceil(heading.font.lineHeight)
            heading.frame=CGRect(x:14,y:cursor+4,width:inner,height:headingHeight)
            scroll.addSubview(heading)
            cursor+=headingHeight+9
            let options=section["options"] as? [[String:Any]] ?? []
            let chips=options.map { item->UIButton in
                let selected=item["selected"] as? Bool == true
                let chip=capsule(item,background:selected ? brandAccent : .tertiarySystemFill,foreground:selected ? onBrandAccent : .label)
                if selected {chip.accessibilityTraits.insert(.selected)}
                return chip
            }
            let sizes=chips.map{chip->CGSize in
                let size=chip.sizeThatFits(CGSize(width:inner,height:200))
                return CGSize(width:max(44,size.width),height:max(44,size.height))
            }
            let wrapped=wrapMapChips(sizes,available:inner)
            for (chip,frame) in zip(chips,wrapped.frames) {
                chip.frame=frame.offsetBy(dx:14,dy:cursor)
                scroll.addSubview(chip)
            }
            cursor+=wrapped.height+6
        }
        cursor+=8
        // The location button stays reachable below an open panel.
        let height=min(cursor,max(120,map.bounds.height-map.safeAreaInsets.bottom-y-68))
        card.frame=CGRect(x:12,y:y,width:width,height:height)
        scroll.frame=card.bounds
        scroll.contentSize=CGSize(width:width,height:cursor)
        card.contentView.addSubview(scroll)
        panelScroll=scroll
        return card
    }
    // A tap on the bare map closes a panel; it still reaches MapKit, so a marker
    // selected by the same tap stays selected and nothing else changes.
    private func installPanelTap() {
        guard let map=map,panelTap==nil else {return}
        let tap=UITapGestureRecognizer(target:self,action:#selector(closePanel(_:)))
        tap.delegate=self;tap.cancelsTouchesInView=false;tap.delaysTouchesEnded=false
        map.addGestureRecognizer(tap);panelTap=tap
    }
    @objc private func closePanel(_ recognizer:UITapGestureRecognizer) {
        if recognizer.state == .ended,panelID != nil {onToolbarAction?("panel:close")}
    }
    private func installCompass() {
        guard let map=map,compass==nil else {return}
        map.showsCompass=false
        let compass=MKCompassButton(mapView:map)
        compass.compassVisibility = .adaptive
        map.addSubview(compass);self.compass=compass
    }

    // MARK: Camera
    private func applyIntent() {
        guard let intent=content.camera,let map=map else {return}
        if appliedCommand == nil {
            let memory=cameraMemory[intent.key]
            if let memory=memory,memory.command==intent.command,let camera=memory.camera {
                // Remounted (tab change, full screen closed): continue where it was.
                planner.resume(memory.mode);lastFollowed=memory.mode.personID ?? lastFollowed
                map.setCamera(camera,animated:false)
                hasCamera=true
            } else {
                start(content.personDay && intent.mode == .all ? .free : intent.mode)
            }
            appliedCommand=intent.command
            layoutControls()
        } else if intent.command != appliedCommand {
            start(intent.mode)
            appliedCommand=intent.command
            layoutControls()
        }
    }
    private func start(_ mode:FollowMode) {
        switch mode {case .person(let id):lastFollowed=id;planner.follow(id);case .free:planner.resume(.free);case .all:lastFollowed=nil;planner.showAll()}
    }
    // Reload the camera another view of the same map (full screen) left behind.
    func resumeFromMemory() {
        guard let intent=content.camera,let memory=cameraMemory[intent.key],memory.command==appliedCommand else {return}
        planner.resume(memory.mode);lastFollowed=memory.mode.personID ?? lastFollowed
        if let camera=memory.camera {map?.setCamera(camera,animated:false);hasCamera=true}
        layoutControls();layoutIndicators()
    }
    func remember() {
        guard let intent=content.camera,let map=map,let command=appliedCommand else {return}
        if cameraMemory[intent.key]==nil && cameraMemory.count>=6 {cameraMemory.removeAll()}
        cameraMemory[intent.key]=CameraMemory(command:command,mode:planner.mode,camera:hasCamera ? (map.camera.copy() as? MKMapCamera) : nil)
    }
    private func visibleBox()->MapBox? {
        guard let map=map,map.bounds.width>80,map.bounds.height>80 else {return nil}
        return box(in:map.bounds.inset(by:cameraPadding(map)))
    }
    // The map area under a screen rectangle of the map view.
    private func box(in inner:CGRect)->MapBox? {
        guard let map=map,inner.width>10,inner.height>10 else {return nil}
        let topLeft=MKMapPoint(map.convert(CGPoint(x:inner.minX,y:inner.minY),toCoordinateFrom:map))
        let bottomRight=MKMapPoint(map.convert(CGPoint(x:inner.maxX,y:inner.maxY),toCoordinateFrom:map))
        var width=bottomRight.x-topLeft.x;if width<0 {width+=MKMapSize.world.width}
        let height=bottomRight.y-topLeft.y
        guard width.isFinite,height.isFinite,width>0,height>0 else {return nil}
        return MapBox(minX:topLeft.x,minY:topLeft.y,width:width,height:height)
    }
    func plan() {
        guard playbackPoint == nil, isPeopleMap || content.pickable,let map=map,let visible=visibleBox() else {return}
        let before=planner.mode
        if let move=planner.plan(targets:content.cameraTargets,visible:visible,now:CACurrentMediaTime()) {
            // The first camera of a new map is set without an animation from the
            // default region; later ones animate.
            let animate=hasCamera
            switch move {
            case .fit(let box,let animated):
                if map.camera.heading != 0 {let camera=(map.camera.copy() as? MKMapCamera) ?? map.camera;camera.heading=0;map.setCamera(camera,animated:false)}
                map.setVisibleMapRect(MKMapRect(x:box.minX,y:box.minY,width:box.width,height:box.height),edgePadding:cameraPadding(map),animated:animated && animate)
            case .centre(let point,let width,let animated):
                let centre=MKMapPoint(x:point.x,y:point.y)
                if let width=width {
                    let height=width*Double(map.bounds.height/max(1,map.bounds.width))
                    map.setVisibleMapRect(MKMapRect(x:centre.x-width/2,y:centre.y-height/2,width:width,height:height),animated:animated && animate)
                } else {
                    map.setCenter(centre.coordinate,animated:animated && animate)
                }
            }
            hasCamera=true
        }
        if planner.mode != before {modeChanged()}
    }
    private func modeChanged() {
        updateLocationButton(content.showsLocate && showsLayers)
        layoutControls();remember()
        onModeChange?(planner.mode,appliedCommand ?? 0)
    }
    func showEveryone() {lastFollowed=nil;planner.showAll();modeChanged();plan()}
    func follow(_ personID:String) {lastFollowed=personID;planner.follow(personID);modeChanged();plan()}
    func selectPerson(_ pin:JourneyPin) {
        if content.pickable {
            let now=CACurrentMediaTime()
            map?.deselectAnnotation(pin,animated:false)
            guard lastPickerBubbleID != pin.pinID || now-lastPickerBubbleTapAt>=0.45 else {return}
            lastPickerBubbleID=pin.pinID
            lastPickerBubbleTapAt=now
            if let members=pin.metadata["members"] as? [[String:Any]],
               members.first?["state"] as? String == "live" { onPick?(pin.coordinate) }
            return
        }
        guard let id=(pin.metadata["members"] as? [[String:Any]])?.first?["id"] as? String else {return}
        map?.deselectAnnotation(pin,animated:false);follow(id)
    }
    // Both MapKit selection and the map-level visual hit test use one action.
    // The latter covers offset labels whose visible frame is away from the anchor.
    @discardableResult func activateActivity(_ annotation:MKAnnotation)->Bool {
        let now=CACurrentMediaTime()
        if let cluster=annotation as? MKClusterAnnotation {
            let members=cluster.memberAnnotations.compactMap{$0 as? JourneyPin}
            guard !members.isEmpty,members.allSatisfy({$0.metadata["kind"] as? String == "step"}) else {return false}
            let key="cluster:"+members.compactMap{$0.metadata["activityID"] as? String}.sorted().joined(separator:",")
            guard activityTapGate.accept(key,now:now) else {return true}
            open(cluster:cluster);return true
        }
        guard let pin=annotation as? JourneyPin,pin.metadata["kind"] as? String == "step",let id=pin.metadata["activityID"] as? String,
              content.pins.contains(where:{$0["kind"] as? String == "step" && $0["activityID"] as? String == id}) else {return false}
        guard activityTapGate.accept("step:"+id,now:now) else {return true}
        map?.deselectAnnotation(pin,animated:false);onActivity?(id);return true
    }
    @objc private func activityTapped(_ recognizer:UITapGestureRecognizer) {
        guard content.personDay,let map=map,recognizer.state == .ended else {return}
        let point=recognizer.location(in:map)
        let visibleFlags=activityViews.allObjects.filter{$0.superview != nil && !$0.isHidden && $0.alpha>0.1}.sorted{$0.displayPriority.rawValue>$1.displayPriority.rawValue}
        for flag in visibleFlags {
            let frame=map.convert(flag.bounds,from:flag).insetBy(dx:-6,dy:-6)
            if frame.contains(point),let annotation=flag.annotation,activateActivity(annotation) {return}
        }
        guard !activityTapGate.isRecent(now:CACurrentMediaTime()) else {return}
        // Annotation taps belong to MapKit (avatars, playback, photos), never a route below them.
        var touched=map.hitTest(point,with:nil)
        while let view=touched {if view is MKAnnotationView || view is UIControl {return};touched=view.superview}
        var hits:[String:CGFloat]=[:]
        for route in content.styled {
            guard let id=route.activityID else {continue}
            var previous:CGPoint?
            for coordinate in route.coordinates {
                let current=map.convert(coordinate,toPointTo:map)
                if let previous=previous {
                    let distance=RouteHitTest.distance(point,from:previous,to:current)
                    if distance<=18 {hits[id]=min(hits[id] ?? 18,distance)}
                }
                previous=current
            }
        }
        if let id=RouteHitTest.activity(in:hits,selected:content.selectedActivity) {onActivity?(id)}
    }
    @objc private func userGesture(_ recognizer:UIGestureRecognizer) {
        let began=recognizer is UITapGestureRecognizer ? recognizer.state == .ended : recognizer.state == .began
        guard began,planner.userMoved() else {return}
        modeChanged()
    }
    func gestureRecognizer(_ gestureRecognizer:UIGestureRecognizer,shouldRecognizeSimultaneouslyWith other:UIGestureRecognizer)->Bool {true}
    func gestureRecognizer(_ gestureRecognizer:UIGestureRecognizer,shouldReceive touch:UITouch)->Bool {
        // Taps on our own controls are not map gestures.
        !(touch.view is UIControl) && !controlViews.contains{touch.view?.isDescendant(of:$0)==true}
    }
    func regionDidChange() {remember();updateDensity();layoutIndicators();layoutActivityFlags()}

    // MARK: Saved-place map
    // A tap on the bare map picks a place. A double tap still zooms: the single tap waits for it to fail.
    private func installPicker() {
        guard let map=map,pickRecognizers.isEmpty else {return}
        let doubleTap=UITapGestureRecognizer(target:nil,action:nil);doubleTap.numberOfTapsRequired=2
        let tap=UITapGestureRecognizer(target:self,action:#selector(pickedPlace(_:)))
        for recognizer in [doubleTap,tap] as [UIGestureRecognizer] {
            recognizer.delegate=self;recognizer.cancelsTouchesInView=false
            map.addGestureRecognizer(recognizer);pickRecognizers.append(recognizer)
        }
        tap.require(toFail:doubleTap)
    }
    @objc private func pickedPlace(_ recognizer:UITapGestureRecognizer) {
        guard recognizer.state == .ended,let map=map else {return}
        let point=recognizer.location(in:map)
        // MapKit and the bare-map recognizer can both receive the same tap.
        // Annotation hit testing must win even after MapKit deselects the bubble.
        if let bubble=pins.values.first(where:{ pin in
            guard pin.metadata["kind"] as? String == "people",let view=map.view(for:pin) else {return false}
            return view.bounds.insetBy(dx:-4,dy:-4).contains(view.convert(point,from:map))
        }) {selectPerson(bubble);return}
        if CACurrentMediaTime()-lastPickerBubbleTapAt<0.45 {return}
        // The compass, the pin (and its callout) and MapKit's own attribution are not the bare map: look up the view
        // chain from whatever was touched.
        var touched=map.hitTest(point,with:nil)
        while let view=touched,view !== map {
            if let annotationView=view as? MKAnnotationView,let bubble=annotationView.annotation as? JourneyPin,
               bubble.metadata["kind"] as? String == "people" {
                selectPerson(bubble)
                return
            }
            let kind=NSStringFromClass(type(of:view))
            if view is UIControl || view is UILabel || view is MKAnnotationView || kind.contains("Attribution") || kind.contains("Callout") || kind.contains("Legal") {return}
            touched=view.superview
        }
        onPick?(map.convert(point,toCoordinateFrom:map))
    }
    // The place being edited stays in view: a radius that outgrows the map zooms it out, and a pin moved off screen (an address, the
    // current location) brings the map to it. A smaller radius never zooms in, and a pin tapped within view never moves the camera.
    // A pin that is merely near the edge is followed without changing the zoom.
    // The embed frames a place that is already there when the map opens; this frames one that appears or moves afterwards.
    private func framePlace(_ next:MapContent) {
        guard let map=map,map.bounds.width>1 else {return}
        if let picker=map as? PlaceEditorMapView,picker.pickerVisibleBounds.height<=80 { return }
        let hasPeople = !next.peoplePins.isEmpty
        if next.pickerPeopleFit != appliedPickerPeopleFit {
            appliedPickerPeopleFit=next.pickerPeopleFit
            if hasPeople {
                showPickerPeople()
                return
            }
        }
        guard let pin=next.placePin,let centre=coordinate(pin["point"]) else {
            placeCentre=nil
            if !framedPickerPeople,hasPeople {
                showPickerPeople()
            } else if !framedPickerCenter,let focus=next.focus {
                framedPickerCenter=true
                map.setRegion(MKCoordinateRegion(center:focus,latitudinalMeters:5000,longitudinalMeters:5000),animated:false)
            }
            return
        }
        framedPickerCenter=true
        let reach=max(pin["radius"] as? Double ?? 0,pin["arrivalRadius"] as? Double ?? 0)
        let previousReach=placeReach,previousCentre=placeCentre,first=previousCentre == nil
        if let previousCentre,previousCentre.latitude==centre.latitude,previousCentre.longitude==centre.longitude,previousReach==reach {return}
        defer {placeCentre=centre;placeReach=reach}
        let visible=map.visibleMapRect
        let across=min(visible.width,visible.height)
        let here=MKMapPoint(centre)
        let offScreen = !visible.insetBy(dx:visible.width*0.1,dy:visible.height*0.1).contains(here)
        let outgrown = reach>previousReach && reach*2*MKMapPointsPerMeterAtLatitude(centre.latitude)>across*0.92
        // Another place altogether (an address on the far side of town): frame it afresh rather than keep a zoom meant for the last one.
        let jumped = previousCentre.map { let there=MKMapPoint($0);return hypot(there.x-here.x,there.y-here.y)>visible.width*3 } ?? false
        let animate = !UIAccessibility.isReduceMotionEnabled
        if first || outgrown || jumped {
            // The first pin (a new place given an address or the current location) is always brought into view.
            map.setVisibleMapRect(next.rect,edgePadding:UIEdgeInsets(top:24,left:24,bottom:24,right:24),animated:!first && animate)
        } else if offScreen {
            // A pin tapped near the edge: follow it, and leave the zoom the person chose.
            map.setCenter(centre,animated:animate)
        }
    }

    func refreshPickerFrame() {
        if content.pickable { framePlace(content) }
    }
    private func cameraPadding(_ map:MKMapView)->UIEdgeInsets {
        guard let picker=map as? PlaceEditorMapView else { return fitPadding }
        let visible=picker.pickerVisibleBounds
        let margin=min(36,visible.height/4)
        return UIEdgeInsets(top:visible.minY+margin,left:24,bottom:map.bounds.maxY-visible.maxY+margin,right:24)
    }
    private func showPickerPeople() {
        framedPickerPeople=true
        framedPickerCenter=true
        showEveryone()
    }

    // MARK: Controls
    private func installControls() {
        guard let map=map,recognizers.isEmpty else {return}
        map.isPitchEnabled=false
        map.showsCompass=false
        // Only the user's own pans, pinches, rotations and double taps count as
        // exploring; the planner's camera animations never do.
        let pan=UIPanGestureRecognizer(target:self,action:#selector(userGesture(_:)))
        let pinch=UIPinchGestureRecognizer(target:self,action:#selector(userGesture(_:)))
        let rotate=UIRotationGestureRecognizer(target:self,action:#selector(userGesture(_:)))
        let doubleTap=UITapGestureRecognizer(target:self,action:#selector(userGesture(_:)));doubleTap.numberOfTapsRequired=2
        for recognizer in [pan,pinch,rotate,doubleTap] as [UIGestureRecognizer] {
            recognizer.delegate=self;recognizer.cancelsTouchesInView=false;recognizer.delaysTouchesEnded=false
            map.addGestureRecognizer(recognizer);recognizers.append(recognizer)
        }
        let activityTap=UITapGestureRecognizer(target:self,action:#selector(activityTapped(_:)))
        activityTap.delegate=self;activityTap.cancelsTouchesInView=false;activityTap.require(toFail:doubleTap)
        map.addGestureRecognizer(activityTap);recognizers.append(activityTap)
        installCompass()
    }
    // Frames follow the current bounds (the full-screen map is created before it
    // has a size), so the column always sits at the right edge.
    private func layoutControls() {
        guard let map=map else {return}
        let right=map.bounds.width-16
        compass?.frame=CGRect(x:right-38,y:compassTop ?? controlTop+44,width:40,height:40)
        layoutStatus()
    }

    // WKWebView content sits behind the embedded map; draw day notices in its native layer.
    private func layoutStatus() {
        guard let map=map else {return}
        if content.loading {
            statusLabel?.isHidden=true
            let mark=loadingMarkView ?? {
                let created=MapLoadingMarkView(frame:.zero)
                map.addSubview(created);loadingMarkView=created
                return created
            }()
            mark.isHidden=false
            mark.frame=CGRect(x:(map.bounds.width-72)/2,y:(map.bounds.height-72)/2,width:72,height:72)
            map.bringSubviewToFront(mark)
            return
        }
        loadingMarkView?.isHidden=true
        let text=content.activityPreview == nil ? content.status : ""
        guard !text.isEmpty else {statusLabel?.isHidden=true;return}
        let label:UILabel
        if let existing=statusLabel {label=existing}
        else {
            label=UILabel();label.font=UIFont.preferredFont(forTextStyle:.footnote)
            label.adjustsFontForContentSizeCategory=true;label.numberOfLines=0
            label.textColor = .label;label.backgroundColor = .secondarySystemBackground
            label.layer.cornerRadius=12;label.clipsToBounds=true;label.textAlignment = .center
            map.addSubview(label);statusLabel=label
        }
        label.text=text;label.accessibilityLabel=text;label.isHidden=false
        let width=max(1,min(400,map.bounds.width-88))
        let height=label.sizeThatFits(CGSize(width:max(1,width-20),height:CGFloat.greatestFiniteMagnitude)).height+20
        let visibleHeight=min(height,max(40,map.bounds.height-map.safeAreaInsets.bottom-64))
        label.frame=CGRect(x:12,y:max(12,map.bounds.height-map.safeAreaInsets.bottom-visibleHeight-44),width:width,height:visibleHeight)
        map.bringSubviewToFront(label)
    }
    // MARK: Edge avatars
    func trackActivityFlag(_ view:MKAnnotationView) {
        guard let flag=view as? ActivityFlagView else {return}
        activityViews.add(flag)
        if let map=map {placeActivityFlag(flag,on:map,obstacles:activityObstacles())}
    }
    private func activityObstacles()->[CGRect] {
        guard let map=map else {return []}
        return content.peoplePins.compactMap { metadata in
            guard let c=coordinate(metadata["point"]),let footprint=activityFootprints[pinID(metadata)] else {return nil}
            let point=map.convert(c,toPointTo:map)
            let target=CGRect(x:point.x+footprint.offset.x-footprint.size.width/2,y:point.y+footprint.offset.y-footprint.size.height/2,width:footprint.size.width,height:footprint.size.height)
            // Cover the animated avatar as well as its destination, so an incoming
            // position cannot briefly paint over the flag during its animation.
            if let pin=pins[pinID(metadata)],let avatar=map.view(for:pin),let parent=avatar.superview,let frame=avatar.layer.presentation()?.frame {
                return target.union(map.convert(frame,from:parent))
            }
            return target
        }
    }
    private func placeActivityFlag(_ flag:ActivityFlagView,on map:MKMapView,obstacles:[CGRect]) {
        guard !flag.isBadge,let annotation=flag.annotation,let size=flag.image?.size else {return}
        let point=map.convert(annotation.coordinate,toPointTo:map)
        flag.place(offset:ActivityFlagPlacement.offset(size:size,at:point,people:obstacles,bounds:map.bounds,previous:flag.centerOffset))
    }
    func layoutActivityFlags() {
        guard content.personDay,let map=map else {return}
        let obstacles=activityObstacles()
        // Track actual views, including MapKit-created clusters, rather than
        // enumerating only source annotations. Weak references also cover reuse.
        for flag in activityViews.allObjects where flag.superview != nil {placeActivityFlag(flag,on:map,obstacles:obstacles)}
    }
    func layoutIndicators() {
        guard isPeopleMap,let map=map,map.bounds.width>80,map.bounds.height>80 else {return}
        layoutActivityFlags()
        layoutControls()
        let bounds=map.bounds
        let middle=CGPoint(x:bounds.midX,y:bounds.midY)
        let centre=MKMapPoint(map.convert(middle,toCoordinateFrom:map))
        let alongX=MKMapPoint(map.convert(CGPoint(x:middle.x+100,y:middle.y),toCoordinateFrom:map))
        let alongY=MKMapPoint(map.convert(CGPoint(x:middle.x,y:middle.y+100),toCoordinateFrom:map))
        let projection=ScreenProjection(centre:MapXY(x:centre.x,y:centre.y),screenCentre:middle,alongX:MapXY(x:alongX.x,y:alongX.y),alongY:MapXY(x:alongY.x,y:alongY.y),distance:100)
        var groups:[String:[[String:Any]]]=[:]
        var items:[(id:String,point:CGPoint)]=[]
        for pin in content.peoplePins {
            if playbackPoint != nil, pinID(pin)==content.playbackID {continue}
            guard let c=coordinate(pin["point"]),let point=projection.screenPoint(mapXY(c)) else {continue}
            let id=pinID(pin)
            groups[id]=pin["members"] as? [[String:Any]] ?? []
            items.append((id,point))
        }
        let size:CGFloat=40
        var blocked=controlViews.map{$0.frame.insetBy(dx:-4,dy:-4)}
        if let compass=compass,compass.alpha>0.01,!compass.isHidden {blocked.append(compass.frame.insetBy(dx:-4,dy:-4))}
        for view in map.subviews where view is UIButton && !(view is EdgeAvatarButton) && !view.isHidden {blocked.append(view.frame.insetBy(dx:-4,dy:-4))}
        // MapKit's Apple Maps logo and Legal link sit at the bottom left (above the
        // photo preview card while it is shown).
        let attribution=bounds.height-map.layoutMargins.bottom
        blocked.append(CGRect(x:0,y:attribution-34,width:130,height:34))
        if let card=cardFrame {blocked.append(card.insetBy(dx:-6,dy:-6))}
        if let label=statusLabel,!label.isHidden {blocked.append(label.frame.insetBy(dx:-6,dy:-6))}
        if let mark=loadingMarkView,!mark.isHidden {blocked.append(mark.frame.insetBy(dx:-6,dy:-6))}
        blocked.append(contentsOf:exclusions())
        let placements=EdgeIndicatorLayout.place(items,bounds:bounds.insetBy(dx:6,dy:6),rail:bounds.insetBy(dx:8+size/2,dy:8+size/2),exclusions:blocked,size:size,spacing:size+6)
        var shown=Set<String>()
        for placement in placements {
            guard let members=groups[placement.id] else {continue}
            shown.insert(placement.id)
            let button:EdgeAvatarButton
            if let existing=indicators[placement.id] {button=existing} else {
                button=EdgeAvatarButton(frame:CGRect(x:0,y:0,width:size,height:size))
                button.alpha=0
                button.addAction(UIAction{[weak self,weak button] _ in
                    guard let self=self,let id=button?.personID,!id.isEmpty else {return}
                    self.follow(id)
                },for:.touchUpInside)
                map.addSubview(button)
                indicators[placement.id]=button
                UIView.animate(withDuration:0.2){button.alpha=1}
            }
            // Redrawn only when the people in it change, not on every frame of a pan.
            if indicatorVersion[placement.id] != contentVersion {
                indicatorVersion[placement.id]=contentVersion
                let data=(try? JSONSerialization.data(withJSONObject:members,options:[.sortedKeys])) ?? Data()
                if indicatorData[placement.id] != data {
                    button.setImage(edgeAvatarImage(members).withRenderingMode(.alwaysOriginal),for:.normal)
                    indicatorData[placement.id]=data
                }
            }
            // Follow whoever is already being followed in this group, else its first person.
            let ids=members.compactMap{$0["id"] as? String}
            button.personID=planner.mode.personID.flatMap{ids.contains($0) ? $0 : nil} ?? ids.first ?? ""
            let names=members.compactMap{$0["name"] as? String}
            let status=(members.first?["state"] as? String)=="stale" ? " Last known position." : ""
            button.accessibilityLabel="\(names.joined(separator:", ")), off screen to the \(compassWord(placement.angle)).\(status)"
            button.accessibilityHint="Shows them on the map"
            button.center=placement.centre
            button.point(towards:placement.angle)
        }
        for (id,button) in indicators where !shown.contains(id) {
            indicators.removeValue(forKey:id);indicatorData.removeValue(forKey:id);indicatorVersion.removeValue(forKey:id)
            UIView.animate(withDuration:0.15,animations:{button.alpha=0},completion:{_ in button.removeFromSuperview()})
        }
    }

    func detach() {
        activityViews.removeAllObjects();activityFootprints=[:]
        remember()
        for recognizer in recognizers+pickRecognizers {recognizer.view?.removeGestureRecognizer(recognizer)}
        recognizers.removeAll();pickRecognizers.removeAll();onPick=nil
        for button in indicators.values {button.removeFromSuperview()}
        indicators.removeAll();indicatorData.removeAll();indicatorVersion.removeAll()
        ([compass,card,locationButton,statusLabel,loadingMarkView] as [UIView?]).forEach{$0?.removeFromSuperview()}
        compass=nil;card=nil;locationButton=nil;statusLabel=nil;loadingMarkView=nil
        selectedPhoto=nil;selectedMarker=nil;highlight=[]
        controlViews.forEach{$0.removeFromSuperview()};controlViews=[];controlsKey=nil;panelScroll=nil;panelID=nil
        panelTap?.view?.removeGestureRecognizer(panelTap!);panelTap=nil
        onModeChange=nil;onPhotoAction=nil;onToolbarAction=nil;onActivity=nil
    }
}

@objc(AppleMapsPlugin)
public class AppleMapsPlugin: CAPPlugin, CAPBridgedPlugin {
    private weak var presentedMap:AppleMapController?
    private var presentedID:String?
    private var embeddedMaps:[String:MKMapView]=[:]
    private var embeddedContent:[String:MapContent]=[:]
    // The newest frame request applied to each map (see MapFrame.accepts).
    private var frameSequence:[String:Int]=[:]
    private var coordinators:[String:MapCoordinator]=[:]
    // Embedded maps hidden while a sheet or the photo viewer covers them.
    private var hiddenMaps=Set<String>()
    // Each map's Full screen button, so nothing outlives the map it opens.
    private var expandButtons:[String:UIButton]=[:]
    private func coordinator(for map:MKMapView)->MapCoordinator? {coordinators.values.first{$0.map===map}}
    private func mapID(for map:MKMapView)->String? {embeddedMaps.first{$0.value===map}?.key}

    // The Map overview's density, photos and highlight routes, once per key.
    @objc func setOverview(_ call:CAPPluginCall) {
        let options=call.options ?? [:]
        DispatchQueue.global(qos:.userInitiated).async {
            let started=CFAbsoluteTimeGetCurrent()
            guard let data=OverviewData(options) else {call.reject("Map overview unavailable");return}
            // Reported for diagnostics: how long parsing took and what was built.
            let stats:[String:Any]=["parseMs":Int((CFAbsoluteTimeGetCurrent()-started)*1000),"levels":data.levels.count,
                "overlays":data.levels.reduce(0){$0+$1.count},"lines":data.levels.reduce(0){$0+$1.reduce(0){$0+$1.polylines.count}},
                "photos":data.photos.count,"highlightRoutes":data.routes.count]
            DispatchQueue.main.async {storeOverview(data);call.resolve(stats)}
        }
    }
    // MapKit draws above the web view, so a web sheet over the map would be
    // hidden. While one is open the map is hidden (keeping its camera, layers and
    // selection) and the web view shows the still image returned here.
    @objc func hide(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id=call.getString("mapID"),let map=self.embeddedMaps[id] else {call.resolve();return}
            let hidden=call.getBool("hidden") ?? true
            var result:[String:Any]=[:]
            if hidden && !map.isHidden && map.bounds.width>1 && map.bounds.height>1 {
                let format=UIGraphicsImageRendererFormat();format.scale=2
                let image=UIGraphicsImageRenderer(bounds:map.bounds,format:format).image { _ in _=map.drawHierarchy(in:map.bounds,afterScreenUpdates:false) }
                if let bytes=image.jpegData(compressionQuality:0.8) {result["image"]="data:image/jpeg;base64,"+bytes.base64EncodedString()}
            }
            if hidden {self.hiddenMaps.insert(id)} else {self.hiddenMaps.remove(id)}
            map.isHidden=hidden || self.presentedID==id
            call.resolve(result)
        }
    }
    fileprivate func reportCamera(_ mapID:String,_ mode:FollowMode,_ command:Int) {
        notifyListeners("cameraChanged",data:["mapID":mapID,"mode":mode.name,"personId":mode.personID.map{$0 as Any} ?? NSNull(),"command":command])
    }
    public let identifier="AppleMapsPlugin"
    public let jsName="AppleMaps"
    public let pluginMethods:[CAPPluginMethod]=[CAPPluginMethod(name:"setAppearance",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"snapshot",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"open",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"close",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"embed",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"resize",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"playback",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"update",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"unembed",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"setOverview",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"hide",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"reset",returnType:CAPPluginReturnPromise)]
    @objc func setAppearance(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            let dark=call.getString("theme")=="dark"
            self.bridge?.viewController?.view.window?.overrideUserInterfaceStyle=dark ? .dark : .light
            let background=dark ? UIColor(red:16/255.0,green:19/255.0,blue:27/255.0,alpha:1) : UIColor(red:246/255.0,green:247/255.0,blue:251/255.0,alpha:1)
            self.bridge?.webView?.backgroundColor=background
            self.bridge?.webView?.scrollView.backgroundColor=background
            self.bridge?.viewController?.setNeedsStatusBarAppearanceUpdate()
            call.resolve()
        }
    }
    @objc func snapshot(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            let content=MapContent(call.options)
            let options=MKMapSnapshotter.Options()
            options.size=CGSize(width:min(900,max(200,call.getDouble("width") ?? 700)),height:min(700,max(150,call.getDouble("height") ?? 350)))
            options.mapRect=content.rect
            if #available(iOS 17.0, *) {options.preferredConfiguration=MKStandardMapConfiguration(elevationStyle:.flat)} else {options.mapType = .standard}
            options.traitCollection=self.bridge?.viewController?.traitCollection ?? UITraitCollection(userInterfaceStyle:.light)
            let snapshotter=MKMapSnapshotter(options:options)
            snapshotter.start { snapshot,error in
                guard let snapshot=snapshot,error==nil else {call.reject("Apple map preview unavailable");return}
                let image=UIGraphicsImageRenderer(size:options.size).image { context in
                    snapshot.image.draw(at:.zero)
                    let ctx=context.cgContext
                    // The overview's density at the zoom band this preview shows.
                    let middle=MKMapPoint(x:options.mapRect.midX,y:options.mapRect.midY).coordinate
                    if let overview=content.overview,
                       let level=DensityLevels.choose(cells:overview.cells,metresPerPoint:options.mapRect.size.width/MKMapPointsPerMeterAtLatitude(middle.latitude)/Double(options.size.width)) {
                        for lines in overview.levels[level] {
                            let style=densityStyle(lines.weight)
                            style.color.setStroke()
                            for line in lines.polylines where line.pointCount>1 {
                                let points=line.points()
                                let path=UIBezierPath();path.move(to:snapshot.point(for:points[0].coordinate))
                                for i in 1..<line.pointCount {path.addLine(to:snapshot.point(for:points[i].coordinate))}
                                path.lineWidth=style.width;path.lineCapStyle = .round;path.lineJoinStyle = .round;path.stroke()
                            }
                        }
                    }
                    for segment in content.routes where segment.count>1 {
                        let path=UIBezierPath();path.move(to:snapshot.point(for:segment[0]));for c in segment.dropFirst(){path.addLine(to:snapshot.point(for:c))}
                        UIColor.white.setStroke();path.lineWidth=7;path.lineJoinStyle = .round;path.lineCapStyle = .round;path.stroke()
                        (content.muted ? UIColor.systemGray3 : routeColor).setStroke();path.lineWidth=3.5;path.stroke()
                    }
                    for route in content.styled {
                        let path=UIBezierPath();path.move(to:snapshot.point(for:route.coordinates[0]));for c in route.coordinates.dropFirst(){path.addLine(to:snapshot.point(for:c))}
                        UIColor.white.setStroke();path.lineWidth=route.width*0.8+3;path.lineJoinStyle = .round;path.lineCapStyle = .round;path.stroke()
                        route.color.setStroke();path.lineWidth=route.width*0.8;path.stroke()
                    }
                    // Unobserved gaps are dashed so the reader sees incomplete coverage
                    // without a solid line implying a route was actually recorded.
                    for gap in content.gaps {
                        let path=UIBezierPath();path.move(to:snapshot.point(for:gap[0]));path.addLine(to:snapshot.point(for:gap[1]))
                        UIColor.white.setStroke();path.lineWidth=7;path.lineCapStyle = .round;path.stroke()
                        ctx.saveGState();ctx.setLineDash(phase:0,lengths:[7,7]);gapColor.setStroke();path.lineWidth=3.5;path.stroke();ctx.restoreGState()
                    }
                    for line in content.estimated {
                        let path=UIBezierPath();path.move(to:snapshot.point(for:line[0]));for c in line.dropFirst(){path.addLine(to:snapshot.point(for:c))}
                        UIColor.white.setStroke();path.lineWidth=7;path.lineJoinStyle = .round;path.lineCapStyle = .round;path.stroke()
                        estimatedColor.setStroke();path.lineWidth=3.5;path.stroke()
                    }
                    // The place radius is rendered on previews (a position's accuracy).
                    for pin in content.pins {
                        guard let center=coordinate(pin["point"]),let radius=pin["radius"] as? Double,radius.isFinite,radius>0 else {continue}
                        let circle=MKCircle(center:center,radius:min(radius,100000))
                        let bounds=circle.boundingMapRect
                        let top=MKMapPoint(x:bounds.midX,y:bounds.minY).coordinate
                        let bottom=MKMapPoint(x:bounds.midX,y:bounds.maxY).coordinate
                        let p1=snapshot.point(for:top),p2=snapshot.point(for:bottom),centerPoint=snapshot.point(for:center)
                        let screenRadius=abs(p2.y-p1.y)/2
                        if screenRadius.isFinite && screenRadius>0 && screenRadius<10000 {
                            let rect=CGRect(x:centerPoint.x-screenRadius,y:centerPoint.y-screenRadius,width:screenRadius*2,height:screenRadius*2)
                            ctx.setFillColor(UIColor.systemBlue.withAlphaComponent(0.13).cgColor)
                            ctx.fillEllipse(in:rect)
                            ctx.setStrokeColor(UIColor.systemBlue.withAlphaComponent(0.85).cgColor)
                            ctx.setLineWidth(2.5)
                            ctx.strokeEllipse(in:rect)
                        }
                    }
                    // Draw normal pins first; full-size photo thumbnails must sit above them.
                    for pin in content.pins where (pin["kind"] as? String) != "photo" {
                        guard let c=coordinate(pin["point"]) else {continue};let p=snapshot.point(for:c)
                        if pin["kind"] as? String == "step" {
                            let image=activityFlagImage(pin["label"] as? String ?? "",selected:pin["selected"] as? Bool == true)
                            image.draw(at:CGPoint(x:p.x-image.size.width/2,y:p.y-image.size.height+4));continue
                        }
                        if (pin["kind"] as? String)=="people" {
                            let marker=peopleMarker(pin)
                            marker.image.draw(at:CGPoint(x:p.x-marker.image.size.width/2+marker.offset.x,y:p.y-marker.image.size.height/2+marker.offset.y))
                            continue
                        }
                        if (pin["kind"] as? String)=="family-live" {
                            let bounds=CGRect(x:p.x-12,y:p.y-12,width:24,height:24)
                            UIColor.systemPurple.setFill();ctx.fillEllipse(in:bounds)
                            UIColor.white.setStroke();ctx.setLineWidth(3);ctx.strokeEllipse(in:bounds)
                            continue
                        }
                        if (pin["kind"] as? String)=="home-presence" {
                            let count=max(1,min(30,pin["count"] as? Int ?? 1))
                            let bounds=CGRect(x:p.x-21,y:p.y-21,width:42,height:42)
                            UIColor.systemPurple.setFill();ctx.fillEllipse(in:bounds)
                            UIColor.white.setStroke();ctx.setLineWidth(3);ctx.strokeEllipse(in:bounds)
                            if let home=UIImage(named:"Letm3goHome") {
                                home.draw(in:bounds.insetBy(dx:5,dy:5))
                                // Keep saying how many people are at Home.
                                if count>1 {
                                    let badge=CGRect(x:bounds.maxX-15,y:bounds.minY-3,width:18,height:18)
                                    UIColor.white.setFill();ctx.fillEllipse(in:badge)
                                    UIColor.systemPurple.setFill();ctx.fillEllipse(in:badge.insetBy(dx:1.5,dy:1.5))
                                    let number=String(count) as NSString
                                    let attributes:[NSAttributedString.Key:Any]=[.font:UIFont.boldSystemFont(ofSize:10),.foregroundColor:UIColor.white]
                                    let s=number.size(withAttributes:attributes)
                                    number.draw(at:CGPoint(x:badge.midX-s.width/2,y:badge.midY-s.height/2),withAttributes:attributes)
                                }
                                continue
                            }
                            let text=("⌂ " + String(count)) as NSString
                            text.draw(at:CGPoint(x:p.x-14,y:p.y-10),withAttributes:[.font:UIFont.boldSystemFont(ofSize:14),.foregroundColor:UIColor.white])
                            continue
                        }
                        let kind=pin["kind"] as? String ?? ""
                        if kind=="start" || kind=="finish" {
                            let color:UIColor=kind=="start" ? .systemGreen : .systemRed
                            let bounds=CGRect(x:p.x-15,y:p.y-15,width:30,height:30)
                            ctx.setFillColor(color.cgColor);ctx.fillEllipse(in:bounds)
                            ctx.setStrokeColor(UIColor.white.cgColor);ctx.setLineWidth(3);ctx.strokeEllipse(in:bounds)
                            let label=(kind=="start" ? "S" : "F") as NSString
                            let attributes:[NSAttributedString.Key:Any]=[.font:UIFont.boldSystemFont(ofSize:15),.foregroundColor:UIColor.white]
                            let size=label.size(withAttributes:attributes)
                            label.draw(at:CGPoint(x:p.x-size.width/2,y:p.y-size.height/2),withAttributes:attributes)
                        } else {
                            let color=kind=="location" ? UIColor.systemBlue : routeColor
                            ctx.setFillColor(color.cgColor);ctx.setStrokeColor(UIColor.white.cgColor);ctx.setLineWidth(2)
                            ctx.fillEllipse(in:CGRect(x:p.x-5,y:p.y-5,width:10,height:10));ctx.strokeEllipse(in:CGRect(x:p.x-5,y:p.y-5,width:10,height:10))
                        }
                    }
                    for pin in content.pins where (pin["kind"] as? String) == "photo" {
                        guard let c=coordinate(pin["point"]),let photoID=pin["photoID"] as? String else {continue}
                        let p=snapshot.point(for:c)
                        if let thumbnail=journalPhotoThumbnail(photoID,size:52) {
                            thumbnail.draw(in:CGRect(x:p.x-26,y:p.y-26,width:52,height:52))
                        }
                    }
                    // Overview photos, one per 36 points so they never pile up.
                    var drawn:[CGPoint]=[]
                    for pin in content.overview?.photos ?? [] {
                        guard drawn.count<60,let c=coordinate(pin["point"]) else {continue}
                        let p=snapshot.point(for:c)
                        guard CGRect(origin:.zero,size:options.size).contains(p),!drawn.contains(where:{hypot($0.x-p.x,$0.y-p.y)<36}) else {continue}
                        drawn.append(p)
                        let marker=overviewPhotoMarker(pin["photoID"] as? String)
                        marker.draw(at:CGPoint(x:p.x-marker.size.width/2,y:p.y-marker.size.height/2))
                    }
                }
                guard let bytes=image.jpegData(compressionQuality:0.85) else {call.reject("Map preview unavailable");return}
                call.resolve(["image":"data:image/jpeg;base64,"+bytes.base64EncodedString()])
            }
        }
    }
    @objc func embed(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id=call.getString("mapID"), let webView=self.bridge?.webView,
                  let x=call.getDouble("x"),let y=call.getDouble("y"),
                  let width=call.getDouble("width"),let height=call.getDouble("height"),
                  width>80,height>80 else {call.reject("Map layout unavailable");return}
            var content=MapContent(call.options)
            let scroll=webView.scrollView
            let previousContent=self.embeddedContent[id]
            // The overview this map already shows stays valid for its key even if
            // the shared store has since let it go. Anything else that is named but
            // not here is reported, so the web layer resends it instead of the map
            // silently showing no routes.
            let requestedOverview=call.getString("overview")
            if content.overview==nil,let key=requestedOverview,let kept=previousContent?.overview,kept.key==key {content.overview=kept}
            let missingOverview=requestedOverview != nil && content.overview==nil
            self.embeddedContent[id]=content
            let map=self.embeddedMaps[id] ?? (content.pickable ? PlaceEditorMapView(frame:.zero) : MKMapView(frame:.zero))
            let isNew=self.embeddedMaps[id] == nil
            // Maps stay in the scroll view, placed from the page's document coordinates (see MapFrame),
            // so they scroll with the page and never depend on the offset at this later moment.
            let sequence=call.getInt("layoutSeq")
            let frame=MapFrame.resolve(pageX:call.getDouble("pageX"),pageY:call.getDouble("pageY"),x:x,y:y,offset:scroll.contentOffset,width:width,height:height)
            // A map created now starts its own numbering; one left from an earlier map with this id cannot block it.
            if self.embeddedMaps[id]==nil {self.frameSequence.removeValue(forKey:id)}
            if MapFrame.accepts(sequence:sequence,lastApplied:self.frameSequence[id]) {
                map.frame=frame
                (map as? PlaceEditorMapView)?.applyScrollClip(call.getObject("clip"))
                if let sequence=sequence {self.frameSequence[id]=sequence}
            }
            map.layer.cornerRadius=16;map.clipsToBounds=true
            if isNew {
                map.isZoomEnabled=true;map.isScrollEnabled=true;map.showsCompass=true
                if #available(iOS 16.0, *) {map.preferredConfiguration=MKStandardMapConfiguration(elevationStyle:.realistic)}
                map.delegate=self
                scroll.addSubview(map)
                scroll.bringSubviewToFront(map)
                self.embeddedMaps[id]=map
            }
            // A place map is only ever the live map: no full-screen view to open from it.
            if isNew && !content.pickable {
                let button=UIButton(type:.system)
                button.setImage(UIImage(systemName:"arrow.up.left.and.arrow.down.right"),for:.normal)
                button.backgroundColor=UIColor.secondarySystemBackground.withAlphaComponent(0.96)
                button.tintColor = .label
                button.layer.cornerRadius=22
                button.layer.shadowOpacity=0.16;button.layer.shadowRadius=4;button.layer.shadowOffset=CGSize(width:0,height:1)
                button.frame=CGRect(x:max(0,width-56),y:12,width:44,height:44)
                button.autoresizingMask=[.flexibleLeftMargin]
                button.tag=mapExpandTag
                button.accessibilityLabel="Open full screen map"
                button.addAction(UIAction { [weak self, weak map] _ in
                    guard let self=self,let map=map,let parent=self.bridge?.viewController,parent.presentedViewController==nil else {return}
                    // Hide the embedded MKMapView while fullscreen MapKit owns the screen.
                    // It otherwise competes for rendering and can leave a blank map.
                    let embedded=self.coordinators[id]
                    embedded?.remember()
                    map.isHidden=true
                    let controller=AppleMapController(content:self.embeddedContent[id] ?? content)
                    controller.onCamera={ [weak self] mode,command in self?.reportCamera(id,mode,command) }
                    controller.onSelectActivity={ [weak self] activityID in self?.notifyListeners("stepSelected",data:["mapID":id,"activityID":activityID]) }
                controller.onToolbar={ [weak self] action in self?.notifyListeners("layersTapped",data:["mapID":id,"action":action]) }
                    controller.onStyle={ [weak self] style in self?.notifyListeners("layersTapped",data:["mapID":id,"action":"style:\(style)"]) }
                    // The full-screen overview continues from this map's view.
                    controller.initialCamera=map.camera.copy() as? MKMapCamera
                    self.presentedMap=controller;self.presentedID=id
                    controller.completion={ [weak self, weak map, weak embedded] result in
                        map?.isHidden=false
                        // Continue from wherever the full-screen map was left.
                        embedded?.resumeFromMemory()
                        if self?.presentedID==id {self?.presentedID=nil}
                        if let action=result["mapAction"] as? String {self?.notifyListeners("layersTapped",data:["mapID":id,"action":action])}
                        if let activityID=result["activityID"] as? String {self?.notifyListeners("stepSelected",data:["mapID":id,"activityID":activityID])}
                        if let photoID=result["photoID"] as? String,let journeyID=result["journeyID"] as? String {
                            self?.notifyListeners("photoSelected",data:["mapID":id,"photoID":photoID,"journeyID":journeyID,"action":result["action"] as? String ?? "photo"])
                        }
                    }
                    let nav=UINavigationController(rootViewController:controller)
                    nav.modalPresentationStyle = .fullScreen
                    parent.present(nav,animated:true)
                },for:.touchUpInside)
                map.addSubview(button)
                self.expandButtons[id]=button
            }
            scroll.bringSubviewToFront(map)
            let coordinator=self.coordinators[id] ?? {
                let created=MapCoordinator(map:map,content:content,controlTop:56,showsLayers:true)
                created.onModeChange={ [weak self] mode,command in self?.reportCamera(id,mode,command) }
                created.onPhotoAction={ [weak self] action,photoID,journeyID in
                    self?.notifyListeners("photoSelected",data:["mapID":id,"photoID":photoID,"journeyID":journeyID,"action":action])
                }
                created.onActivity={ [weak self] activityID in self?.notifyListeners("stepSelected",data:["mapID":id,"activityID":activityID]) }
                created.onToolbarAction={ [weak self] action in self?.notifyListeners("layersTapped",data:["mapID":id,"action":action]) }
                created.onPick={ [weak self] coordinate in self?.notifyListeners("locationPicked",data:["mapID":id,"latitude":coordinate.latitude,"longitude":coordinate.longitude]) }
                self.coordinators[id]=created
                return created
            }()
            coordinator.apply(content)
            // The full-screen map opened from this one shows the same people as they move.
            if self.presentedID==id {self.presentedMap?.update(content)}
            if content.camera == nil && !content.pickable {
                // The WebView may mount before account/location restoration finishes.
                // Do not preserve an empty map's default country/world viewport when
                // the first usable positions or the user's initial focus arrive.
                let initialPositions=content.layersActive != nil ? previousContent == nil : (previousContent?.coordinates.isEmpty ?? true)
                let initialFocus=content.layersActive == nil && previousContent?.focus == nil && content.focus != nil
                if !content.coordinates.isEmpty && (call.getBool("preserveViewport") != true || initialPositions || initialFocus) {
                    map.setVisibleMapRect(content.rect,edgePadding:UIEdgeInsets(top:38,left:25,bottom:38,right:25),animated:false)
                }
            }
            var result:[String:Any]=missingOverview ? ["missingOverview":true] : [:]
            result["frame"]=Self.frameReport(map.frame)
            call.resolve(result)
        }
    }
    // Live content update: move existing annotations in place and leave the map
    // view, camera, gestures, selection, routes and photos untouched. The WebView
    // uses this for position/activity changes instead of re-embedding the map.
    @objc func playback(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            if let id=call.getString("mapID"), let coordinator=self.coordinators[id],
               let scope=call.getString("scope"), coordinator.content.playbackScope == scope {
                coordinator.movePlayback(coordinate(call.options["point"]),title:call.getString("title"),activityID:call.getString("activityID"))
            }
            call.resolve()
        }
    }
    @objc func update(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id=call.getString("mapID"),let coordinator=self.coordinators[id] else {
                call.resolve(["missing":true]);return
            }
            var content=MapContent(call.options)
            // A live update names the same overview key but does not resend its
            // large payload. Keep the data this map already has; otherwise every
            // position update would clear the density map and photos.
            if content.overview==nil, let key=call.getString("overview"),
               let existing=self.embeddedContent[id]?.overview, existing.key==key {content.overview=existing}
            self.embeddedContent[id]=content
            coordinator.apply(content)
            if self.presentedID==id {self.presentedMap?.update(content)}
            call.resolve()
        }
    }
    // Viewport-only update for a sheet drag, rotation or keyboard change: move
    // and resize the existing MKMapView without re-applying content, refitting the
    // camera or touching overlays. A full embed is reserved for structure changes.
    @objc func resize(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id=call.getString("mapID"),let map=self.embeddedMaps[id],
                  let webView=self.bridge?.webView,
                  let x=call.getDouble("x"),let y=call.getDouble("y"),
                  let width=call.getDouble("width"),let height=call.getDouble("height"),
                  width>80,height>80 else {call.resolve(["missing":true]);return}
            let scroll=webView.scrollView
            let sequence=call.getInt("layoutSeq")
            let frame=MapFrame.resolve(pageX:call.getDouble("pageX"),pageY:call.getDouble("pageY"),x:x,y:y,offset:scroll.contentOffset,width:width,height:height)
            // A request measured before one already applied is ignored: it would move the map back.
            guard MapFrame.accepts(sequence:sequence,lastApplied:self.frameSequence[id]) else {
                call.resolve(["stale":true,"frame":Self.frameReport(map.frame)]);return
            }
            if let sequence=sequence {self.frameSequence[id]=sequence}
            if map.frame != frame { map.frame=frame }
            (map as? PlaceEditorMapView)?.applyScrollClip(call.getObject("clip"))
            self.coordinators[id]?.refreshPickerFrame()
            map.setNeedsLayout()
            if self.presentedID==id {self.presentedMap?.view.setNeedsLayout()}
            call.resolve(["resized":true,"frame":Self.frameReport(map.frame)])
        }
    }
    // Where the map actually is, in the same document coordinates the page measures in, so the
    // page can check the two agree (and move the map again if they do not).
    private static func frameReport(_ frame:CGRect)->[String:Double] {
        ["x":Double(frame.minX),"y":Double(frame.minY),"width":Double(frame.width),"height":Double(frame.height)]
    }
    // Everything the plugin holds for one map, removed together.
    private func removeMap(_ id:String) {
        guard let map=self.embeddedMaps.removeValue(forKey:id) else {return}
        self.embeddedContent.removeValue(forKey:id)
        self.frameSequence.removeValue(forKey:id)
        self.hiddenMaps.remove(id)
        self.expandButtons.removeValue(forKey:id)?.removeFromSuperview()
        self.coordinators.removeValue(forKey:id)?.detach()
        map.delegate=nil;map.removeFromSuperview()
    }
    @objc func unembed(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            if let id=call.getString("mapID") {self.removeMap(id)}
            call.resolve()
        }
    }
    // A new page has no maps. A web content reload runs no React cleanup, so whatever
    // the previous page embedded is removed here.
    @objc func reset(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            Array(self.embeddedMaps.keys).forEach{self.removeMap($0)}
            self.presentedMap?.close();self.presentedMap=nil;self.presentedID=nil
            call.resolve()
        }
    }
    @objc func close(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            if let id=call.getString("mapID"),id==self.presentedID {self.presentedMap?.close();self.presentedMap=nil;self.presentedID=nil}
            call.resolve()
        }
    }
    @objc func open(_ call:CAPPluginCall) {
        DispatchQueue.main.async {
            guard let parent=self.bridge?.viewController,parent.presentedViewController==nil else {call.reject("Close the current screen first");return}
            let controller=AppleMapController(content:MapContent(call.options))
            let mapID=call.getString("mapID")
            if let mapID=mapID {
                controller.onCamera={ [weak self] mode,command in self?.reportCamera(mapID,mode,command) }
                controller.onSelectActivity={ [weak self] activityID in self?.notifyListeners("stepSelected",data:["mapID":mapID,"activityID":activityID]) }
                controller.onToolbar={ [weak self] action in self?.notifyListeners("layersTapped",data:["mapID":mapID,"action":action]) }
                // Continue the full-screen map from the embedded map's current camera
                // so open/close never re-fits, whatever path triggered presentation.
                if let embedded=self.embeddedMaps[mapID], !embedded.isHidden {
                    self.coordinators[mapID]?.remember()
                    controller.initialCamera=embedded.camera.copy() as? MKMapCamera
                    embedded.isHidden=true
                }
            }
            self.presentedMap=controller;self.presentedID=mapID
            controller.completion={ [weak self] result in
                if let mapID=mapID {
                    self?.coordinators[mapID]?.resumeFromMemory()
                    self?.embeddedMaps[mapID]?.isHidden=false
                }
                call.resolve(result)
            }
            let navigation=UINavigationController(rootViewController:controller)
            navigation.modalPresentationStyle = .fullScreen
            parent.present(navigation,animated:true)
        }
    }
}
private class JourneyPin:MKPointAnnotation {
    var metadata:[String:Any]=[:]
    var pinID=""
    // A photo of the Map overview: clustered, and selecting it previews its journey.
    var isOverviewPhoto=false
}
private class AppleMapController:UIViewController,MKMapViewDelegate {
    let content:MapContent
    let map=MKMapView()
    var completion:(([String:Any])->Void)?
    var onCamera:((FollowMode,Int)->Void)?
    // Where the embedded map was, so the full-screen overview opens on the same view.
    var initialCamera:MKMapCamera?
    private var finished=false
    private var coordinator:MapCoordinator?
    private weak var styles:UISegmentedControl?
    var onStyle:((String)->Void)?
    var onToolbar:((String)->Void)?
    var onSelectActivity:((String)->Void)?
    init(content:MapContent){self.content=content;super.init(nibName:nil,bundle:nil)}
    // New positions while the full-screen people map is open.
    func update(_ next:MapContent) {if isViewLoaded {coordinator?.apply(next)}}
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        coordinator?.plan();coordinator?.updateDensity();coordinator?.layoutIndicators()
    }
    required init?(coder:NSCoder){fatalError("init(coder:) unavailable")}
    override func viewDidLoad(){
        super.viewDidLoad();title="Your journey"
        view.backgroundColor = .systemBackground
        map.delegate=self;map.translatesAutoresizingMaskIntoConstraints=false
        if #available(iOS 16.0, *) {map.preferredConfiguration=MKStandardMapConfiguration(elevationStyle:.realistic)} else {map.mapType = .standard}
        map.showsCompass=true;map.showsScale=true
        // A map never starts location recording. Only the recorder requests location access.
        map.showsUserLocation=false
        view.addSubview(map)
        NSLayoutConstraint.activate([map.leadingAnchor.constraint(equalTo:view.leadingAnchor),map.trailingAnchor.constraint(equalTo:view.trailingAnchor),map.topAnchor.constraint(equalTo:view.safeAreaLayoutGuide.topAnchor),map.bottomAnchor.constraint(equalTo:view.safeAreaLayoutGuide.bottomAnchor)])
        navigationItem.leftBarButtonItem=UIBarButtonItem(barButtonSystemItem:.close,target:self,action:#selector(close))
        let styles=UISegmentedControl(items:["Map","Satellite"]);styles.selectedSegmentIndex=content.mapStyle=="satellite" ? 1 : 0;if let style=content.mapStyle {applyMapStyle(map,style)};styles.addTarget(self,action:#selector(styleChanged(_:)),for:.valueChanged);styles.translatesAutoresizingMaskIntoConstraints=false;view.addSubview(styles)
        styles.backgroundColor = .secondarySystemBackground
        self.styles=styles;styles.isHidden=content.controls != nil
        NSLayoutConstraint.activate([styles.centerXAnchor.constraint(equalTo:view.centerXAnchor),styles.topAnchor.constraint(equalTo:map.topAnchor,constant:16),styles.widthAnchor.constraint(equalToConstant:220),styles.heightAnchor.constraint(equalToConstant:36)])
        if content.camera != nil || content.overview != nil {
            // The people map and the route overview: same annotations, density,
            // photos, camera, edge avatars and controls as the embedded map,
            // continuing from its camera and mode.
            let coordinator=MapCoordinator(map:map,content:content,controlTop:content.controls == nil ? 60 : 12,showsLayers:content.controls != nil)
            coordinator.exclusions={ [weak self] in
                guard let self=self,let styles=self.styles,!styles.isHidden else {return []}
                return [self.view.convert(styles.frame,to:self.map).insetBy(dx:-6,dy:-6)]
            }
            coordinator.onModeChange={ [weak self] mode,command in self?.onCamera?(mode,command) }
            coordinator.onToolbarAction={ [weak self] action in if action.hasPrefix("pday:open:") {self?.finish(["mapAction":action.replacingOccurrences(of:"pday:open:",with:"pday:open-fullscreen:")])}else{self?.onToolbar?(action)} }
            coordinator.onActivity={ [weak self] id in self?.onSelectActivity?(id) }
            coordinator.onPhotoAction={ [weak self] action,photoID,journeyID in self?.finish(["photoID":photoID,"journeyID":journeyID,"action":action]) }
            self.coordinator=coordinator
            if content.camera == nil {
                if let camera=initialCamera {map.setCamera(camera,animated:false)}
                else if !content.coordinates.isEmpty {map.setVisibleMapRect(content.rect,edgePadding:UIEdgeInsets(top:80,left:35,bottom:80,right:35),animated:false)}
            }
            coordinator.apply(content)
            return
        }
        for gap in content.gaps {
            map.addOverlay(GapPolyline(coordinates:gap,count:gap.count),level:.aboveLabels)
        }
        for line in content.estimated {map.addOverlay(EstimatedPolyline(coordinates:line,count:line.count),level:.aboveLabels)}
        // Use the same complete coordinate sequence as the preview; draw above labels
        // to prevent Apple Maps road styling from obscuring portions of sparse routes.
        for line in routeOverlays(content) {map.addOverlay(line,level:.aboveLabels)}
        for metadata in content.pins {
            guard let c=coordinate(metadata["point"]) else {continue}
            let pin=JourneyPin();pin.coordinate=c;pin.title=metadata["title"] as? String;pin.subtitle=metadata["subtitle"] as? String;pin.metadata=metadata;map.addAnnotation(pin)
            if let r=metadata["radius"] as? Double,r.isFinite,r>0 {map.addOverlay(MKCircle(center:c,radius:min(r,100000)))}
        }
        if let camera=initialCamera {map.setCamera(camera,animated:false)}
        else if !content.coordinates.isEmpty {map.setVisibleMapRect(content.rect,edgePadding:UIEdgeInsets(top:80,left:35,bottom:80,right:35),animated:false)}
        else {map.setRegion(MKCoordinateRegion(center:CLLocationCoordinate2D(latitude:0,longitude:0),span:MKCoordinateSpan(latitudeDelta:140,longitudeDelta:300)),animated:false)}
    }
    override func viewDidDisappear(_ animated:Bool){super.viewDidDisappear(animated);coordinator?.remember();if !finished {finished=true;completion?(["cancelled":true])};coordinator?.detach();map.delegate=nil}
    private func finish(_ result:[String:Any]) {guard !finished else{return};finished=true;coordinator?.remember();dismiss(animated:true){self.completion?(result)}}
    func mapView(_ mapView:MKMapView,regionDidChangeAnimated animated:Bool) {coordinator?.regionDidChange()}
    func mapViewDidChangeVisibleRegion(_ mapView:MKMapView) {coordinator?.layoutIndicators()}
    @objc func close(){finish(["cancelled":true])}
    @objc func styleChanged(_ sender:UISegmentedControl){
        let style=sender.selectedSegmentIndex==0 ? "standard" : "satellite"
        applyMapStyle(map,style);onStyle?(style)
    }
    func mapView(_ mapView:MKMapView,rendererFor overlay:MKOverlay)->MKOverlayRenderer {
        if let lines=overlay as? DensityLines {return densityRenderer(lines,dimmed:coordinator?.densityDimmed ?? false)}
        if let line=overlay as? HighlightLine {return highlightRenderer(line)}
        if let line=overlay as? EstimatedPolyline {return estimatedRenderer(line)}
        if let gap=overlay as? GapPolyline {let renderer=MKPolylineRenderer(polyline:gap);renderer.strokeColor=gapColor;renderer.lineWidth=4;renderer.lineCap = .round;renderer.lineDashPattern=[6,6];return renderer}
        if let live=overlay as? LivePolyline {let renderer=MKPolylineRenderer(polyline:live);renderer.strokeColor=brandAccent;renderer.lineWidth=6;renderer.lineCap = .round;renderer.lineJoin = .round;return renderer}
        if let line=overlay as? StyledLine {return styledRenderer(line)}
        if let line=overlay as? MKPolyline {let renderer=MKPolylineRenderer(polyline:line);renderer.strokeColor=routeColor;renderer.lineWidth=5;renderer.lineCap = .round;renderer.lineJoin = .round;return renderer}
        if let circle=overlay as? MKCircle {let renderer=MKCircleRenderer(circle:circle);renderer.strokeColor = .systemBlue;renderer.fillColor=UIColor.systemBlue.withAlphaComponent(0.12);renderer.lineWidth=1;return renderer}
        return MKOverlayRenderer(overlay:overlay)
    }
    func mapView(_ mapView:MKMapView,viewFor annotation:MKAnnotation)->MKAnnotationView? {
        if let view=activityAnnotationView(mapView,annotation) {coordinator?.trackActivityFlag(view);return view}
        if let view=overviewAnnotationView(mapView,annotation) {return view}
        guard let pin=annotation as? JourneyPin else{return nil}
        let kind=pin.metadata["kind"] as? String
        if kind=="playback" {return playbackMarker(pin)}
        if kind=="people" {let view=peopleAnnotationView(mapView,pin);if coordinator?.content.personDay == true {view.zPriority = .defaultSelected};return view}
        if kind=="friend-live" {
            let view=MKAnnotationView(annotation:pin,reuseIdentifier:nil)
            view.image=friendInitialBubble((pin.title ?? "F").components(separatedBy:" · ").first ?? "F")
            view.centerOffset=CGPoint(x:0,y:-22)
            view.canShowCallout=true
            view.displayPriority = .required
            return view
        }
        if kind=="family-live" {
            let marker=MKMarkerAnnotationView(annotation:pin,reuseIdentifier:nil)
            marker.markerTintColor = .systemPurple
            marker.glyphImage=UIImage(systemName:"person.crop.circle.fill")
            marker.canShowCallout=true
            return marker
        }
        if kind=="home-presence" {
            let view=MKAnnotationView(annotation:pin,reuseIdentifier:nil)
            view.image=homeMarkerArtwork() ?? UIImage(systemName:"house.fill")
            view.centerOffset=CGPoint(x:0,y:-18)
            view.canShowCallout=true
            return view
        }
        if kind=="photo",let photoID=pin.metadata["photoID"] as? String,
           let thumbnail=journalPhotoThumbnail(photoID,size:52) {
            let view=MKAnnotationView(annotation:pin,reuseIdentifier:nil)
            view.image=thumbnail;view.centerOffset=CGPoint(x:0,y:-24)
            if (pin.metadata["selected"] as? Bool) == true {
                view.layer.borderWidth=3;view.layer.borderColor=UIColor.systemOrange.cgColor
                view.layer.cornerRadius=8
                view.isAccessibilityElement=true;view.accessibilityTraits=[.button,.selected]
            }
            view.canShowCallout=true
            view.rightCalloutAccessoryView=UIButton(type:.detailDisclosure)
            return view
        }
        if kind=="segment" {return segmentMarker(pin)}
        let marker=MKMarkerAnnotationView(annotation:pin,reuseIdentifier:nil);marker.canShowCallout=true
        marker.markerTintColor=kind=="location" ? .systemBlue : (kind=="photo" && (pin.metadata["selected"] as? Bool)==true ? .systemOrange : routeColor)
        marker.glyphImage=UIImage(systemName:kind=="photo" ? "photo" : "mappin")
        if kind=="start" || kind=="finish" {marker.markerTintColor = kind=="start" ? .systemGreen : .systemRed;marker.glyphImage=nil;marker.glyphText=kind=="start" ? "S" : "F";marker.displayPriority = .required}
        if kind=="photo" {marker.rightCalloutAccessoryView=UIButton(type:.detailDisclosure)}
        return marker
    }
    func mapView(_ mapView:MKMapView,didAdd views:[MKAnnotationView]) {coordinator?.layoutActivityFlags()}
    func mapView(_ mapView:MKMapView,didDeselect view:MKAnnotationView) {coordinator?.deselected(view.annotation)}
    func mapView(_ mapView:MKMapView,didSelect view:MKAnnotationView) {
        if let pin=view.annotation as? JourneyPin,(pin.metadata["kind"] as? String)=="people" {coordinator?.selectPerson(pin);return}
        if let annotation=view.annotation,coordinator?.activateActivity(annotation) == true {return}
        if let cluster=view.annotation as? MKClusterAnnotation {coordinator?.open(cluster:cluster);return}
        if let pin=view.annotation as? JourneyPin,pin.isOverviewPhoto {coordinator?.select(photo:pin);return}
        guard let pin=view.annotation as? JourneyPin,
              (pin.metadata["kind"] as? String)=="photo",
              let photo=pin.metadata["photoID"] as? String,
              let journey=pin.metadata["journeyID"] as? String else{return}
        finish(["photoID":photo,"journeyID":journey])
    }
    func mapView(_ mapView:MKMapView,annotationView view:MKAnnotationView,calloutAccessoryControlTapped control:UIControl){
        guard let pin=view.annotation as? JourneyPin,let photo=pin.metadata["photoID"] as? String,let journey=pin.metadata["journeyID"] as? String else{return}
        finish(["photoID":photo,"journeyID":journey])
    }
}

extension AppleMapsPlugin: MKMapViewDelegate {
    private func reportPhotoSelection(_ mapView:MKMapView,_ annotation:MKAnnotation?) {
        guard let pin=annotation as? JourneyPin,!pin.isOverviewPhoto,
              (pin.metadata["kind"] as? String)=="photo",
              let photoID=pin.metadata["photoID"] as? String,
              let journeyID=pin.metadata["journeyID"] as? String else {return}
        var data:[String:Any]=["photoID":photoID,"journeyID":journeyID,"action":"photo"]
        if let id=mapID(for:mapView) {data["mapID"]=id}
        notifyListeners("photoSelected",data:data)
    }
    public func mapView(_ mapView:MKMapView,didAdd views:[MKAnnotationView]) {coordinator(for:mapView)?.layoutActivityFlags()}
    public func mapView(_ mapView:MKMapView,didSelect view:MKAnnotationView) {
        if let pin=view.annotation as? JourneyPin,(pin.metadata["kind"] as? String)=="people" {coordinator(for:mapView)?.selectPerson(pin);return}
        if let annotation=view.annotation,coordinator(for:mapView)?.activateActivity(annotation) == true {return}
        if let cluster=view.annotation as? MKClusterAnnotation {coordinator(for:mapView)?.open(cluster:cluster);return}
        if let pin=view.annotation as? JourneyPin,pin.isOverviewPhoto {coordinator(for:mapView)?.select(photo:pin);return}
        // A community segment on the Map's Segments layer opens its details in the
        // web layer; the pin is deselected so tapping it again works.
        if let pin=view.annotation as? JourneyPin,let segmentID=pin.metadata["segmentID"] as? String,!segmentID.isEmpty,let id=mapID(for:mapView) {
            mapView.deselectAnnotation(pin,animated:false)
            notifyListeners("segmentSelected",data:["mapID":id,"segmentID":segmentID])
            return
        }
        reportPhotoSelection(mapView,view.annotation)
    }
    public func mapView(_ mapView:MKMapView,didDeselect view:MKAnnotationView) {
        coordinator(for:mapView)?.deselected(view.annotation)
    }
    public func mapView(_ mapView:MKMapView,regionDidChangeAnimated animated:Bool) {
        coordinator(for:mapView)?.regionDidChange()
        // The visible area once the map settles, so the web layer can load what is
        // in view (the Segments layer) instead of everything.
        if let id=mapID(for:mapView) {
            let region=mapView.region
            notifyListeners("regionChanged",data:["mapID":id,
                "minLat":region.center.latitude-region.span.latitudeDelta/2,"maxLat":region.center.latitude+region.span.latitudeDelta/2,
                "minLon":region.center.longitude-region.span.longitudeDelta/2,"maxLon":region.center.longitude+region.span.longitudeDelta/2])
        }
    }
    // Called for every frame of a pan, pinch or camera animation, so edge avatars
    // track the map smoothly.
    public func mapViewDidChangeVisibleRegion(_ mapView:MKMapView) {
        coordinator(for:mapView)?.layoutIndicators()
    }
    public func mapView(_ mapView:MKMapView,annotationView view:MKAnnotationView,calloutAccessoryControlTapped control:UIControl) {
        reportPhotoSelection(mapView,view.annotation)
    }
    public func mapView(_ mapView:MKMapView,viewFor annotation:MKAnnotation)->MKAnnotationView? {
        if let view=activityAnnotationView(mapView,annotation) {coordinator(for:mapView)?.trackActivityFlag(view);return view}
        if let view=overviewAnnotationView(mapView,annotation) {return view}
        guard let pin=annotation as? JourneyPin else{return nil}
        let kind=pin.metadata["kind"] as? String ?? ""
        if kind=="people" {let view=peopleAnnotationView(mapView,pin);if coordinator(for:mapView)?.content.personDay == true {view.zPriority = .defaultSelected};return view}
        if kind=="segment" {return segmentMarker(pin)}
        if kind=="step" {return activityAnnotationView(mapView,pin)}
        if kind=="playback" {return playbackMarker(pin)}
        let marker=MKMarkerAnnotationView(annotation:pin,reuseIdentifier:nil)
        marker.canShowCallout=true
        if kind=="friend-live" {
            let view=MKAnnotationView(annotation:pin,reuseIdentifier:nil)
            view.image=friendInitialBubble((pin.title ?? "F").components(separatedBy:" · ").first ?? "F")
            view.centerOffset=CGPoint(x:0,y:-22)
            view.canShowCallout=true
            view.displayPriority = .required
            return view
        }
        if kind=="start" || kind=="finish" {
            marker.markerTintColor=kind=="start" ? .systemGreen : .systemRed
            marker.glyphText=kind=="start" ? "S" : "F"
            marker.displayPriority = .required
        } else if kind=="photo" {
            if let photoID=pin.metadata["photoID"] as? String,
               let thumbnail=journalPhotoThumbnail(photoID,size:52) {
                let view=MKAnnotationView(annotation:pin,reuseIdentifier:nil)
                view.image=thumbnail
                view.centerOffset=CGPoint(x:0,y:-24)
                if (pin.metadata["selected"] as? Bool) == true {
                    view.layer.borderWidth=3;view.layer.borderColor=UIColor.systemPink.cgColor
                    view.layer.cornerRadius=8
                    view.isAccessibilityElement=true;view.accessibilityTraits=[.button,.selected]
                }
                view.canShowCallout=true
                view.displayPriority = .required
                view.rightCalloutAccessoryView=UIButton(type:.detailDisclosure)
                return view
            }
            marker.markerTintColor = (pin.metadata["selected"] as? Bool)==true ? .systemPink : .systemOrange
            marker.glyphImage=UIImage(systemName:"photo")
        } else if kind=="home-presence" {
            let view=MKAnnotationView(annotation:pin,reuseIdentifier:nil)
            view.image=homeMarkerArtwork() ?? UIImage(systemName:"house.fill")
            view.centerOffset=CGPoint(x:0,y:-18)
            view.canShowCallout=true
            return view
        } else if kind=="place" {
            // The pin of the saved-place map: the circles say what it is, so no label under it and nothing to open.
            marker.markerTintColor = .systemBlue
            marker.titleVisibility = .hidden
            marker.canShowCallout=false
        } else {
            marker.markerTintColor = .systemBlue
        }
        return marker
    }
    public func mapView(_ mapView:MKMapView,rendererFor overlay:MKOverlay)->MKOverlayRenderer {
        if let lines=overlay as? DensityLines {return densityRenderer(lines,dimmed:coordinator(for:mapView)?.densityDimmed ?? false)}
        if let line=overlay as? HighlightLine {return highlightRenderer(line)}
        if let line=overlay as? EstimatedPolyline {return estimatedRenderer(line)}
        if let gap=overlay as? GapPolyline {
            let renderer=MKPolylineRenderer(polyline:gap)
            renderer.strokeColor=gapColor;renderer.lineWidth=4;renderer.lineCap = .round;renderer.lineDashPattern=[6,6]
            return renderer
        }
        if let live=overlay as? LivePolyline {let renderer=MKPolylineRenderer(polyline:live);renderer.strokeColor=brandAccent;renderer.lineWidth=6;renderer.lineCap = .round;renderer.lineJoin = .round;return renderer}
        if let line=overlay as? StyledLine {return styledRenderer(line)}
        if let route=overlay as? MKPolyline {
            let renderer=MKPolylineRenderer(polyline:route)
            renderer.strokeColor=routeColor;renderer.lineWidth=4;renderer.lineCap = .round
            return renderer
        }
        // Accuracy of the signed-in user's position (and saved-place radii).
        if let circle=overlay as? MKCircle {
            let renderer=MKCircleRenderer(circle:circle)
            switch circle.title {
            case "arrival":
                // A Home's arrival and place-name circle: dashed and light, behind its recognition circle.
                renderer.strokeColor=UIColor.systemBlue.withAlphaComponent(0.55);renderer.fillColor=UIColor.systemBlue.withAlphaComponent(0.05)
                renderer.lineWidth=1.5;renderer.lineDashPattern=[7,5]
            case "place":
                renderer.strokeColor=UIColor.systemBlue.withAlphaComponent(0.85);renderer.fillColor=UIColor.systemBlue.withAlphaComponent(0.14);renderer.lineWidth=2
            default:
                renderer.strokeColor=UIColor.systemBlue.withAlphaComponent(0.6);renderer.fillColor=UIColor.systemBlue.withAlphaComponent(0.1);renderer.lineWidth=1
            }
            return renderer
        }
        return MKOverlayRenderer(overlay:overlay)
    }
}

// MARK: Native Activity Details

// One persistent MKMapView for the native Activity Details screen, drawn by the same
// coordinator, overlays and annotations as every other map. It has no knowledge of
// the web view: the screen owns the view and hands content in, and MapCoordinator
// rebuilds overlays only when the routes themselves change.
final class ActivityMapEngine:NSObject,MKMapViewDelegate {
    let map:MKMapView
    var onPhoto:((String)->Void)?
    // While a tap means something else, a pin takes no selection or callout.
    var ignoresSelection=false
    private let coordinator:MapCoordinator
    init(map:MKMapView) {
        self.map=map
        coordinator=MapCoordinator(map:map,content:MapContent([:]),controlTop:56)
        super.init()
        map.delegate=self
        map.isZoomEnabled=true;map.isScrollEnabled=true;map.isRotateEnabled=true;map.isPitchEnabled=true
        map.showsCompass=true;map.showsScale=false
        // A map never starts location recording. Only the recorder requests location access.
        map.showsUserLocation=false
        if #available(iOS 16.0, *) {map.preferredConfiguration=MKStandardMapConfiguration(elevationStyle:.realistic)}
    }
    deinit {coordinator.detach();map.delegate=nil}
    func apply(_ options:[String:Any]) {coordinator.apply(MapContent(options))}
    var hasRoute:Bool {!coordinator.content.routes.isEmpty || !coordinator.content.styled.isEmpty}
    var overlayRebuilds:Int {coordinator.overlayRebuilds}
    func fit(insets:UIEdgeInsets,animated:Bool) {
        let content=coordinator.content
        guard !content.coordinates.isEmpty else {return}
        map.setVisibleMapRect(content.rect,edgePadding:insets,animated:animated && !UIAccessibility.isReduceMotionEnabled)
    }
    func style(_ style:String) {applyMapStyle(map,style)}
    private func reportPhoto(_ annotation:MKAnnotation?) {
        guard let pin=annotation as? JourneyPin,(pin.metadata["kind"] as? String)=="photo",let photoID=pin.metadata["photoID"] as? String else {return}
        onPhoto?(photoID)
    }
    func mapView(_ mapView:MKMapView,didSelect view:MKAnnotationView) {
        if ignoresSelection {mapView.deselectAnnotation(view.annotation,animated:false);return}
        reportPhoto(view.annotation)
    }
    func mapView(_ mapView:MKMapView,annotationView view:MKAnnotationView,calloutAccessoryControlTapped control:UIControl) {reportPhoto(view.annotation)}
    func mapView(_ mapView:MKMapView,viewFor annotation:MKAnnotation)->MKAnnotationView? {
        guard let pin=annotation as? JourneyPin else {return nil}
        let kind=pin.metadata["kind"] as? String ?? ""
        if kind=="segment" {return segmentMarker(pin)}
        if kind=="photo",let photoID=pin.metadata["photoID"] as? String {
            let view=MKAnnotationView(annotation:pin,reuseIdentifier:nil)
            // Decoded in the background: a pin never reads a photo on the main thread.
            view.image=overviewPhotoMarker(photoID,size:52,load:false)
            if cachedJournalPhoto(photoID,size:47,circle:true)==nil {
                loadJournalPhoto(photoID,size:47,circle:true) { [weak view,weak pin] in
                    guard let view=view,let pin=pin,view.annotation===pin else {return}
                    view.image=overviewPhotoMarker(photoID,size:52,load:false)
                }
            }
            view.centerOffset=CGPoint(x:0,y:-24);view.canShowCallout=true;view.displayPriority = .required
            view.rightCalloutAccessoryView=UIButton(type:.detailDisclosure)
            view.accessibilityLabel=pin.title ?? "Activity photo"
            if (pin.metadata["selected"] as? Bool)==true {
                view.layer.borderWidth=3;view.layer.borderColor=UIColor.systemPink.cgColor;view.layer.cornerRadius=8
                view.isAccessibilityElement=true;view.accessibilityTraits=[.button,.selected]
            }
            return view
        }
        let marker=MKMarkerAnnotationView(annotation:pin,reuseIdentifier:nil);marker.canShowCallout=true
        if kind=="start" || kind=="finish" {
            marker.markerTintColor=kind=="start" ? .systemGreen : .systemRed
            marker.glyphText=kind=="start" ? "S" : "F";marker.displayPriority = .required
        } else if kind=="photo" {
            marker.markerTintColor=(pin.metadata["selected"] as? Bool)==true ? .systemPink : .systemOrange
            marker.glyphImage=UIImage(systemName:"photo")
        }
        return marker
    }
    func mapView(_ mapView:MKMapView,rendererFor overlay:MKOverlay)->MKOverlayRenderer {
        if let line=overlay as? EstimatedPolyline {return estimatedRenderer(line)}
        if let gap=overlay as? GapPolyline {
            let renderer=MKPolylineRenderer(polyline:gap)
            renderer.strokeColor=gapColor;renderer.lineWidth=4;renderer.lineCap = .round;renderer.lineDashPattern=[6,6]
            return renderer
        }
        if let live=overlay as? LivePolyline {let renderer=MKPolylineRenderer(polyline:live);renderer.strokeColor=brandAccent;renderer.lineWidth=6;renderer.lineCap = .round;renderer.lineJoin = .round;return renderer}
        if let line=overlay as? StyledLine {return styledRenderer(line)}
        if let route=overlay as? MKPolyline {
            let renderer=MKPolylineRenderer(polyline:route)
            renderer.strokeColor=routeColor;renderer.lineWidth=4;renderer.lineCap = .round
            return renderer
        }
        return MKOverlayRenderer(overlay:overlay)
    }
}

// Private journal photos for the native screen: read, decrypted and decoded away
// from the main thread, downsampled to the size shown, cached per account.
enum ActivityPhotoStore {
    static func thumbnail(_ photoID:String,size:CGFloat)->UIImage? {cachedJournalPhoto(photoID,size:size,circle:false)}
    static func loadThumbnail(_ photoID:String,size:CGFloat,done:@escaping(UIImage?)->Void) {
        if let cached=thumbnail(photoID,size:size) {done(cached);return}
        guard let file=journalPhotoFile(photoID,size:size,circle:false) else {done(nil);return}
        let scale=UIScreen.main.scale
        photoQueue.async {
            let image=renderJournalPhoto(file,size:size,circle:false,scale:scale)
            DispatchQueue.main.async {done(image)}
        }
    }
    // The picture itself, no larger than `pixels` along its longest side.
    static func loadFull(activityID:String,photoID:String,pixels:CGFloat,done:@escaping(UIImage?)->Void) {
        let recorder=LocationRecorder.shared
        guard recorder.uiUnlocked,let storage=recorder.storage,
              let photo=recorder.trips.first(where:{$0.id==activityID})?.details?.photos.first(where:{$0.id==photoID}) else {done(nil);return}
        let name="media/\(photo.filename)"
        photoQueue.async {
            var image:UIImage?
            if let data=try? storage.readData(name:name),let source=CGImageSourceCreateWithData(data as CFData,nil) {
                let options:[CFString:Any]=[kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,
                    kCGImageSourceShouldCacheImmediately:true,kCGImageSourceThumbnailMaxPixelSize:pixels]
                image=CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary).map{UIImage(cgImage:$0)}
            }
            DispatchQueue.main.async {done(image)}
        }
    }
}
