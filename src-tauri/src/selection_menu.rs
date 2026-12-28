//! Native WebView2 menu extensions. Keep the browser's default menu and actions.
use super::{selection_page, Website};
use std::rc::Rc;
use tauri::{AppHandle, Emitter};
use webview2_com::{
    take_pwstr, ContextMenuRequestedEventHandler, CustomItemSelectedEventHandler,
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2ContextMenuRequestedEventArgs, ICoreWebView2ContextMenuTarget,
        ICoreWebView2Controller, ICoreWebView2Environment9, ICoreWebView2_11,
        COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND,
        COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_SELECTED_TEXT,
    },
};
use windows::core::{w, Interface, Result, BOOL, PWSTR};
use wry::{WebView, WebViewExtWindows};

struct Context {
    app: AppHandle,
    website: Website,
    view: ICoreWebView2_11,
    controller: ICoreWebView2Controller,
    environment: ICoreWebView2Environment9,
}

pub(super) struct SelectionMenu {
    context: Rc<Context>,
    token: i64,
}

impl SelectionMenu {
    pub(super) fn install(app: &AppHandle, website: Website, view: &WebView) -> Result<Self> {
        let context = Rc::new(Context {
            app: app.clone(),
            website,
            view: view.webview().cast()?,
            controller: view.controller(),
            environment: view.environment().cast()?,
        });
        // The WebView holds the handler. Never capture it (or the Site) strongly.
        let weak = Rc::downgrade(&context);
        let handler = ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
            if let (Some(context), Some(args)) = (weak.upgrade(), args) {
                let _ = context.extend(&args);
            }
            Ok(())
        }));
        let mut token = 0;
        // Wry creates and drops this Site on the WebView2 UI thread.
        unsafe {
            context
                .view
                .add_ContextMenuRequested(&handler, &mut token)?
        };
        Ok(Self { context, token })
    }
}

impl Drop for SelectionMenu {
    fn drop(&mut self) {
        unsafe {
            let _ = self.context.view.remove_ContextMenuRequested(self.token);
        }
    }
}

impl Context {
    // Check metadata both when opening the menu and when activating a command.
    // No selection content is requested here. Never forward either URI.
    fn eligible(&self, target: &ICoreWebView2ContextMenuTarget) -> Result<bool> {
        let mut visible = BOOL::default();
        let mut main = BOOL::default();
        let mut editable = BOOL::default();
        let mut selected = BOOL::default();
        let mut kind = Default::default();
        unsafe {
            self.controller.IsVisible(&mut visible)?;
            target.IsRequestedForMainFrame(&mut main)?;
            target.IsEditable(&mut editable)?;
            target.HasSelection(&mut selected)?;
            target.Kind(&mut kind)?;
            if !visible.as_bool()
                || !main.as_bool()
                || editable.as_bool()
                || !selected.as_bool()
                || kind != COREWEBVIEW2_CONTEXT_MENU_TARGET_KIND_SELECTED_TEXT
            {
                return Ok(false);
            }
            let mut page = PWSTR::null();
            target.PageUri(&mut page)?;
            let page = take_pwstr(page);
            if !selection_page(self.website, &page) {
                return Ok(false);
            }
            let mut frame = PWSTR::null();
            target.FrameUri(&mut frame)?;
            let mut source = PWSTR::null();
            if take_pwstr(frame) != page {
                return Ok(false);
            }
            self.view.Source(&mut source)?;
            Ok(take_pwstr(source) == page)
        }
    }

    fn extend(self: &Rc<Self>, args: &ICoreWebView2ContextMenuRequestedEventArgs) -> Result<()> {
        let target = unsafe { args.ContextMenuTarget()? };
        if !self.eligible(&target)? {
            return Ok(());
        }
        let menu = unsafe { args.MenuItems()? };
        for (index, label, action) in [
            (0, w!("保存到知时"), "save"),
            (1, w!("加入摘录篮"), "basket"),
        ] {
            let item = unsafe {
                self.environment.CreateContextMenuItem(
                    label,
                    None,
                    COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND,
                )?
            };
            // Each command belongs to this specific request. Retain only its
            // native target, never the event args, menu collection or item.
            let weak = Rc::downgrade(self);
            let target = target.clone();
            let click = CustomItemSelectedEventHandler::create(Box::new(move |_, _| {
                if let Some(context) = weak.upgrade() {
                    context.activate(&target, action)?;
                }
                Ok(())
            }));
            unsafe {
                let mut token = 0;
                item.add_CustomItemSelected(&click, &mut token)?;
                menu.InsertValueAtIndex(index, &item)?;
            }
        }
        Ok(())
    }

    fn activate(
        &self,
        target: &ICoreWebView2ContextMenuTarget,
        action: &'static str,
    ) -> Result<()> {
        if self.eligible(target)? {
            let mut text = PWSTR::null();
            unsafe { target.SelectionText(&mut text)? };
            let text = take_pwstr(text);
            if !text.trim().is_empty() {
                let _ = self.app.emit_to(
                    "main",
                    "official-selection",
                    (self.website.id(), action, text),
                );
            }
        }
        Ok(())
    }
}
